from __future__ import annotations
import math, time
from pathlib import Path
import numpy as np
import onnxruntime as ort
from ml.stetho.features import log_mel, stack_frames
from ml.stetho.health import ae_health, baseline_stats
from ml.stetho.physics import analyze, band_analytic, diagnose, envelope_spectrum

MODEL_PATH = Path(__file__).resolve().parents[1] / "web/public/models/stetho_ae.onnx"
FAULT_NAMES = {"imbalance":"Imbalance","misalignment":"Misalignment","looseness":"Mechanical looseness","bearing":"Bearing wear","airflow":"Airflow blockage"}
ADVICE = {
 "imbalance":"Check the blades for dust build-up, a chip or a bent blade, and make sure the blade hub is seated straight.",
 "misalignment":"Check that the motor shaft and blade hub sit in line and that the guard or housing is not twisted.",
 "looseness":"Tighten the mounting screws, the guard clips and the blade-retaining nut; look for a cracked base.",
 "bearing":"Listen at the motor housing for grinding; clean and lubricate the bearing or plan a bearing/motor replacement.",
 "airflow":"Remove anything blocking the inlet or outlet, clean the grille, and check the filter if there is one.",
 "anomaly":"The sound changed but matches no known fault pattern. Re-record in a quiet room; if it persists, inspect the machine.",
 "healthy":"No action needed. Keep checking regularly to track the trend.",
}
LABELS = {"imbalance":"imbalance","misalignment":"misalignment","looseness":"mechanical looseness","bearing":"bearing wear","airflow":"airflow blockage","anomaly":"an unclassified anomaly","healthy":"healthy"}
_session = None

def _model():
    global _session
    if _session is None:
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 1
        opts.inter_op_num_threads = 1
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        _session = ort.InferenceSession(str(MODEL_PATH), sess_options=opts, providers=["CPUExecutionProvider"])
        if "x" not in {v.name for v in _session.get_inputs()} or "err" not in {v.name for v in _session.get_outputs()}:
            raise RuntimeError("Unexpected monitoring ONNX model interface.")
    return _session

def _quality(audio):
    y = np.asarray(audio, dtype=np.float32)
    if not y.size: raise ValueError("The recording is empty.")
    v = y.astype(np.float64)
    rms = float(np.sqrt(np.mean(v * v)))
    clipped = float(np.count_nonzero(np.abs(y) > .99) / y.size)
    return {"rms":rms,"rmsDb":20*math.log10(rms+1e-9),"clipped":clipped,"ok":rms>.002 and clipped<.001}

def _measure(audio, hint):
    y = np.asarray(audio, dtype=np.float32)
    vectors = stack_frames(log_mel(y))
    if vectors.ndim != 2 or vectors.shape[1] != 640 or vectors.shape[0] < 1:
        raise ValueError("The recording is too short for the monitoring model.")
    errors = _model().run(["err"], {"x":np.ascontiguousarray(vectors,dtype=np.float32)})[0]
    measures = analyze(y, hint)
    centered = y.astype(np.float64); centered -= centered.mean()
    ef, es = envelope_spectrum(band_analytic(centered, 300, 3000))
    env = {"f":ef[:8000].tolist(),"s":es[:8000].tolist()}
    return np.asarray(errors,dtype=np.float64), measures, {"env":env}

def make_baseline(audio):
    started = time.perf_counter()
    quality = _quality(audio)
    errors, measures, spectra = _measure(audio, None)
    return {"ts":int(time.time()*1000),"quality":quality,"ae":baseline_stats(errors),
            "measures":measures,"env":spectra["env"],
            "timing":{"totalMs":(time.perf_counter()-started)*1000}}

def _js_round(value):
    return math.floor(float(value)+.5)

def _fuse_browser(errors, base, rules):
    h_ae, z = ae_health(errors, base)
    score = float(np.mean(errors))
    top = rules[0]
    second = rules[1]["severity"] if len(rules)>1 else 0.0
    health = min(h_ae, 100-70*top["severity"])
    if top["severity"] >= .5:
        label = top["id"]
        confidence = top["severity"]*(1-(.5*second)/(top["severity"]+1e-9))
        confidence = .5*confidence+.5*(1-h_ae/100) if h_ae<80 else .8*confidence
    elif health < 65:
        label="anomaly"; confidence=1-health/100
    else:
        label="healthy"; confidence=health/100*(1-top["severity"])
    band="green" if health>=80 else "yellow" if health>=50 else "red"
    return {"health":_js_round(health*10)/10,"healthAe":h_ae,"z":z,"aeScore":score,
            "label":label,"band":band,"confidence":float(np.clip(confidence,0,1))}

def _evidence(result, machine):
    top=result["rules"][0]
    return {"machine":machine,"health":_js_round(result["fused"]["health"]),
      "band":result["fused"]["band"],"label":result["fused"]["label"],
      "confidence_pct":_js_round(result["fused"]["confidence"]*100),
      "ae_z":float(f'{result["fused"]["z"]:.1f}'),
      "rpm":_js_round(result["measures"]["rpm"]),
      "fired":[r["id"] for r in result["rules"] if r["severity"]>=.5],
      "top_rule":{"id":top["id"],"severity_pct":_js_round(top["severity"]*100),
        "evidence":[{"name":v[0],"now":float(f"{v[1]:.1f}"),
          "baseline":float(f"{v[2]:.1f}"),"unit":v[3]} for v in top["evidence"]]}}

def _report(ev):
    label=ev["label"]
    if label=="healthy":
        lead=f'{ev["machine"]} sounds healthy: health {ev["health"]}/100, running at about {ev["rpm"]} RPM.'
    elif label=="anomaly":
        lead=f'{ev["machine"]} sounds different from its healthy baseline (health {ev["health"]}/100), but no specific fault pattern matched.'
    else:
        lead=f'Health {ev["health"]}/100. Most likely cause: {LABELS[label]} (confidence {ev["confidence_pct"]}%).'
    why=""
    if label not in ("healthy","anomaly"):
        item=ev["top_rule"]["evidence"][0]
        if item["unit"]=="dB" and item["baseline"]==0:
            change=f'{item["name"]} is {("+" if item["now"]>0 else "")}{item["now"]} dB versus baseline'
        else:
            unit=f' {item["unit"]}' if item["unit"] and item["unit"]!="count" else ""
            change=f'{item["name"]} is {item["now"]}{unit} (baseline {item["baseline"]})'
        why=f" Evidence: {change}."
    elif label=="anomaly":
        why=f' The autoencoder\'s error is {ev["ae_z"]} standard deviations above this machine\'s baseline.'
    return {"text":f"{lead}{why} {ADVICE[label]}","source":"cloud template"}

def run_check(audio, baseline, machine_name):
    started=time.perf_counter()
    quality=_quality(audio)
    hint={"f1":baseline["measures"]["f1_hz"],"blades":baseline["measures"]["blades"]}
    errors, measures, spectra=_measure(audio,hint)
    rules=diagnose(measures,baseline["measures"])
    for rule in rules: rule["name"]=FAULT_NAMES[rule["id"]]
    fused=_fuse_browser(errors,baseline["ae"],rules)
    if not quality["ok"]: fused["confidence"]*=.5
    result={"ts":int(time.time()*1000),"quality":quality,"measures":measures,
      "spectra":spectra,"rules":rules,"fused":fused}
    result["evidence"]=_evidence(result,machine_name)
    result["report"]=_report(result["evidence"])
    result["timing"]={"totalMs":(time.perf_counter()-started)*1000}
    return result
