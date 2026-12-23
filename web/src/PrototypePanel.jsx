import { useRef, useState } from 'react'

const STORAGE_KEY = 'acoustiq_motor_assessments_v1'

function number(value, digits = 2) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed.toLocaleString(undefined, { maximumFractionDigits: digits }) : '—'
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null)
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function eventValue(event, keys) {
  return firstDefined(...keys.map((key) => event?.[key]))
}

function featureMetricValues(features) {
  return Object.values(features).flatMap((value) => {
    const feature = asObject(value)

    if (Object.keys(feature).length) {
      return [feature.median, feature.p90]
        .filter((item) => item !== undefined && item !== null)
        .map(Number)
    }

    return [Number(value)]
  }).filter(Number.isFinite)
}

function buildEngineeringInterpretation(signature, temporal, occupancy, eventCount) {
  const motorElevated = signature.elevated_vs_healthy_reference === true
  const temporalElevated = temporal.elevated_vs_healthy_reference === true
  const occupancyNumber = Number(occupancy)
  const occupancyText = Number.isFinite(occupancyNumber)
    ? `${occupancyNumber.toFixed(2)}%`
    : 'unavailable'
  const count = Number(eventCount)
  const countText = Number.isFinite(count) ? count : 'unavailable'

  let summary

  if (motorElevated && temporalElevated) {
    summary =
      `Both Motor Signature and temporal evidence are elevated against the current experimental healthy reference. ` +
      `The temporal detector identified ${countText} events, with normalized band-RMS event occupancy of ${occupancyText}. ` +
      `The agreement between the two channels makes this recording a strong candidate for engineering follow-up.`
  } else if (motorElevated) {
    summary =
      'Motor Signature evidence is elevated against the current experimental healthy reference. ' +
      'The feature pattern should be checked against operating conditions and independent mechanical measurements.'
  } else if (temporalElevated) {
    summary =
      `Temporal evidence is elevated against the current experimental healthy reference. ` +
      `The detector identified ${countText} events, with normalized band-RMS event occupancy of ${occupancyText}.`
  } else {
    summary =
      'Neither evidence channel is elevated against the current experimental healthy reference. ' +
      'This does not prove that the machine is fault-free.'
  }

  const possibleRisks = []

  if (motorElevated || temporalElevated) {
    possibleRisks.push(
      'If the acoustic pattern reflects a real mechanical condition, sustained friction or repeated impacts could contribute to accelerated wear and local heating.'
    )
    possibleRisks.push(
      'If looseness, alignment changes, resonance or abnormal loading are present, continued operation could contribute to secondary component stress and unplanned downtime.'
    )
    possibleRisks.push(
      'The recording does not identify the exact source, isolate a component or confirm a bearing defect.'
    )
  } else {
    possibleRisks.push(
      'This result does not identify an elevated acoustic risk against the current experimental reference. Continue normal condition monitoring.'
    )
  }

  const recommendedChecks = [
    'Repeat the recording at a known, stable operating speed and load, keeping microphone position and recording gain consistent.',
    'Verify the result with vibration spectrum and time-waveform measurements.',
    'Check bearing-housing temperature, lubrication condition, coupling alignment, mounting and possible looseness.',
    'Review motor current and operating load, then compare repeat measurements with a confirmed healthy baseline under matched conditions.'
  ]

  return {
    summary,
    possibleRisks,
    recommendedChecks,
    caution:
      'These are possible engineering concerns to investigate, not predictions or confirmed faults. Do not make a maintenance safety or shutdown decision from this acoustic result alone.'
  }
}

function readHistory() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}

function saveHistory(item) {
  const history = [item, ...readHistory()].slice(0, 100)
  localStorage.setItem(STORAGE_KEY, JSON.stringify(history))
  window.dispatchEvent(new Event('acoustiq-assessments-updated'))
}

function downloadFile(name, content, type) {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

function Metric({ label, value, detail }) {
  return (
    <div className="motor-metric">
      <span>{label}</span>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
    </div>
  )
}

function FeatureBar({ label, value, max }) {
  const feature = asObject(value)
  const median = firstDefined(feature.median, feature.value, feature.mean, value)
  const p90 = firstDefined(feature.p90, feature.percentile_90)
  const numericMedian = Number(median)

  const width = Number.isFinite(numericMedian) && max > 0
    ? Math.max(2, Math.min(100, numericMedian / max * 100))
    : 2

  return (
    <div className="motor-feature-chart-row">
      <div>
        <span>{label}</span>
        <strong>
          {number(median, 4)}
          <small> median</small>
          {p90 !== undefined && (
            <> · {number(p90, 4)}<small> P90</small></>
          )}
        </strong>
      </div>
      <div className="motor-feature-track">
        <i style={{ width: `${width}%` }} />
      </div>
    </div>
  )
}


const motorPanelTranslations = {'fr': {'ACOUSTIC DIAGNOSTICS': 'DIAGNOSTICS ACOUSTIQUES', 'Motor assessment': 'Évaluation du moteur', 'Analyze recorded motor sound using the frozen Motor Signature V1.1 and normalized temporal evidence models.': 'Analysez le son enregistré du moteur Ã  l’aide du modèle Motor Signature V1.1 figé et des modèles normalisés de preuves temporelles.', 'ENGINE V1.1 · EXPERIMENTAL': 'MOTEUR V1.1 · EXPÉRIMENTAL', 'RECORDING INPUT': 'ENREGISTREMENT AUDIO', 'Upload motor recording': 'Importer un enregistrement moteur', 'MAX 100 MB': 'MAXIMUM 100 MO', 'Machine / asset name': 'Nom de la machine / équipement', 'Drop an audio recording here': 'Déposez un enregistrement audio ici', 'or click to browse': 'ou cliquez pour parcourir', 'Run motor assessment': 'Lancer l’évaluation du moteur', 'LOCAL RECORDS': 'DOSSIERS LOCAUX', 'Assessment history': 'Historique des évaluations', 'Export CSV': 'Exporter CSV', 'Completed assessments will be saved in this browser. Audio files are not stored in assessment history.': 'Les évaluations terminées seront enregistrées dans ce navigateur. Les fichiers audio ne sont pas conservés dans l’historique.', 'Important engineering limitations': 'Limites techniques importantes', 'This is an experimental acoustic screening tool, not a confirmed fault diagnosis.': 'Il s’agit d’un outil expérimental de dépistage acoustique, et non d’un diagnostic de panne confirmé.', 'The current comparison dataset contains two healthy recordings and one faulty-labelled recording.': 'Le jeu de données de comparaison actuel contient deux enregistrements sains et un enregistrement étiqueté comme défectueux.', 'The faulty label has not been independently verified by inspection or vibration analysis.': 'L’étiquette de défaut n’a pas été vérifiée indépendamment par inspection ou analyse vibratoire.', 'No universal alarm threshold, sensitivity, specificity, false-alarm rate or generalization performance has been established.': 'Aucun seuil d’alarme universel, aucune sensibilité, spécificité, fréquence de fausses alertes ni performance de généralisation n’ont été établis.', 'The Motor Anomaly Index is exploratory, not a probability. Temporal occupancy is normalized band-RMS event occupancy, not raw energy occupancy.': 'L’indice d’anomalie du moteur est exploratoire et ne représente pas une probabilité. L’occupation temporelle correspond Ã  l’occupation des événements RMS de bande normalisée, et non Ã  l’occupation de l’énergie brute.', 'File exceeds the 100 MB upload limit.': 'Le fichier dépasse la limite d’importation de 100 Mo.', 'Ready for analysis': 'Prêt pour l’analyse', 'Remove file': 'Supprimer le fichier', 'Analyzing recording…': 'Analyse de l’enregistrement…', 'ANALYSIS COMPLETE': 'ANALYSE TERMINÉE', 'Acoustic assessment results': 'Résultats de l’évaluation acoustique', 'Export JSON': 'Exporter JSON', 'Print report': 'Imprimer le rapport', 'RECORDING DURATION': 'DURÉE DE L’ENREGISTREMENT', 'ANALYZED SEGMENTS': 'SEGMENTS ANALYSÉS', 'SIGNATURE MEDIAN': 'MÉDIANE DE SIGNATURE', 'Exploratory anomaly index': 'Indice d’anomalie exploratoire', 'SIGNATURE P90': 'SIGNATURE P90', '90th percentile': '90e percentile', 'TEMPORAL OCCUPANCY': 'OCCUPATION TEMPORELLE', 'Normalized band-RMS event occupancy': 'Occupation normalisée des événements RMS de bande', 'TEMPORAL EVENTS': 'ÉVÉNEMENTS TEMPORELS', 'Evidence comparison': 'Comparaison des preuves', 'Evidence comparison returned': 'Comparaison des preuves obtenue', 'Motor Signature elevated': 'Signature moteur élevée', 'Temporal evidence elevated': 'Preuves temporelles élevées', 'Not supplied': 'Non fourni', 'Yes': 'Oui', 'No': 'Non', 'MEASURED ACOUSTIC FEATURES': 'CARACTÉRISTIQUES ACOUSTIQUES MESURÉES', 'Feature profile': 'Profil des caractéristiques', 'No feature breakdown was returned': 'Aucune ventilation des caractéristiques n’a été fournie', 'TEMPORAL ANALYSIS': 'ANALYSE TEMPORELLE', 'Detected events': 'Événements détectés', 'EVENTS': 'ÉVÉNEMENTS', 'Start (s)': 'Début (s)', 'End (s)': 'Fin (s)', 'Duration (s)': 'Durée (s)', 'Peak': 'Pic', 'No individual event records were returned': 'Aucun enregistrement individuel d’événement n’a été fourni', 'INTERPRETATION': 'INTERPRÉTATION', 'Assessment report': 'Rapport d’évaluation', 'Analysis limitations': 'Limites de l’analyse', 'Date': 'Date', 'Machine': 'Machine', 'Signature median': 'Médiane de signature', 'Occupancy': 'Occupation', 'Completed assessments': 'Évaluations terminées', 'Machine name': 'Nom de la machine', 'Analysis failed': 'Échec de l’analyse', 'Assessment completed': 'Évaluation terminée', 'Delete assessment': 'Supprimer l’évaluation', 'Clear history': 'Effacer l’historique', 'Clear all assessment history? This cannot be undone.': 'Effacer tout l’historique des évaluations ? Cette action est irréversible.'}, 'de': {'ACOUSTIC DIAGNOSTICS': 'AKUSTISCHE DIAGNOSTIK', 'Motor assessment': 'Motorbewertung', 'Analyze recorded motor sound using the frozen Motor Signature V1.1 and normalized temporal evidence models.': 'Analysieren Sie aufgezeichnete Motorgeräusche mit dem eingefrorenen Motor Signature V1.1 und normalisierten zeitlichen Evidenzmodellen.', 'ENGINE V1.1 · EXPERIMENTAL': 'ENGINE V1.1 · EXPERIMENTELL', 'RECORDING INPUT': 'AUFNAHME', 'Upload motor recording': 'Motoraufnahme hochladen', 'MAX 100 MB': 'MAX. 100 MB', 'Machine / asset name': 'Maschinen- / Anlagenname', 'Drop an audio recording here': 'Audiodatei hier ablegen', 'or click to browse': 'oder zum Durchsuchen klicken', 'Run motor assessment': 'Motorbewertung starten', 'LOCAL RECORDS': 'LOKALE AUFZEICHNUNGEN', 'Assessment history': 'Bewertungsverlauf', 'Export CSV': 'CSV exportieren', 'Completed assessments will be saved in this browser. Audio files are not stored in assessment history.': 'Abgeschlossene Bewertungen werden in diesem Browser gespeichert. Audiodateien werden nicht im Bewertungsverlauf gespeichert.', 'Important engineering limitations': 'Wichtige technische Einschränkungen', 'This is an experimental acoustic screening tool, not a confirmed fault diagnosis.': 'Dies ist ein experimentelles akustisches Screening-Werkzeug und keine bestätigte Fehlerdiagnose.', 'The current comparison dataset contains two healthy recordings and one faulty-labelled recording.': 'Der aktuelle Vergleichsdatensatz enthält zwei Aufnahmen eines intakten Motors und eine als fehlerhaft gekennzeichnete Aufnahme.', 'The faulty label has not been independently verified by inspection or vibration analysis.': 'Die Fehlerkennzeichnung wurde nicht unabhängig durch Inspektion oder Schwingungsanalyse überprüft.', 'No universal alarm threshold, sensitivity, specificity, false-alarm rate or generalization performance has been established.': 'Es wurden keine universellen Alarmgrenzwerte sowie keine Sensitivität, Spezifität, Fehlalarmrate oder Generalisierungsleistung nachgewiesen.', 'The Motor Anomaly Index is exploratory, not a probability. Temporal occupancy is normalized band-RMS event occupancy, not raw energy occupancy.': 'Der Motor-Anomalieindex ist experimentell und keine Wahrscheinlichkeit. Die zeitliche Belegung beschreibt die normalisierte Band-RMS-Ereignisbelegung, nicht die Rohenergiebelegung.', 'File exceeds the 100 MB upload limit.': 'Die Datei überschreitet das Upload-Limit von 100 MB.', 'Ready for analysis': 'Analysebereit', 'Remove file': 'Datei entfernen', 'Analyzing recording…': 'Aufnahme wird analysiert…', 'ANALYSIS COMPLETE': 'ANALYSE ABGESCHLOSSEN', 'Acoustic assessment results': 'Ergebnisse der akustischen Bewertung', 'Export JSON': 'JSON exportieren', 'Print report': 'Bericht drucken', 'RECORDING DURATION': 'AUFNAHMEDAUER', 'ANALYZED SEGMENTS': 'ANALYSIERTE SEGMENTE', 'SIGNATURE MEDIAN': 'SIGNATUR-MEDIAN', 'Exploratory anomaly index': 'Experimenteller Anomalieindex', 'SIGNATURE P90': 'SIGNATUR P90', '90th percentile': '90. Perzentil', 'TEMPORAL OCCUPANCY': 'ZEITLICHE BELEGUNG', 'Normalized band-RMS event occupancy': 'Normalisierte Band-RMS-Ereignisbelegung', 'TEMPORAL EVENTS': 'ZEITLICHE EREIGNISSE', 'Evidence comparison': 'Evidenzvergleich', 'Evidence comparison returned': 'Evidenzvergleich verfügbar', 'Motor Signature elevated': 'Motorsignatur erhöht', 'Temporal evidence elevated': 'Zeitliche Evidenz erhöht', 'Not supplied': 'Nicht angegeben', 'Yes': 'Ja', 'No': 'Nein', 'MEASURED ACOUSTIC FEATURES': 'GEMESSENE AKUSTISCHE MERKMALE', 'Feature profile': 'Merkmalsprofil', 'No feature breakdown was returned': 'Es wurde keine Merkmalsaufschlüsselung zurückgegeben', 'TEMPORAL ANALYSIS': 'ZEITANALYSE', 'Detected events': 'Erkannte Ereignisse', 'EVENTS': 'EREIGNISSE', 'Start (s)': 'Start (s)', 'End (s)': 'Ende (s)', 'Duration (s)': 'Dauer (s)', 'Peak': 'Spitze', 'No individual event records were returned': 'Es wurden keine einzelnen Ereignisdatensätze zurückgegeben', 'INTERPRETATION': 'INTERPRETATION', 'Assessment report': 'Bewertungsbericht', 'Analysis limitations': 'Analysebeschränkungen', 'Date': 'Datum', 'Machine': 'Maschine', 'Signature median': 'Signatur-Median', 'Occupancy': 'Belegung', 'Completed assessments': 'Abgeschlossene Bewertungen', 'Machine name': 'Maschinenname', 'Analysis failed': 'Analyse fehlgeschlagen', 'Assessment completed': 'Bewertung abgeschlossen', 'Delete assessment': 'Bewertung löschen', 'Clear history': 'Verlauf löschen', 'Clear all assessment history? This cannot be undone.': 'Gesamten Bewertungsverlauf löschen? Dieser Vorgang kann nicht rückgängig gemacht werden.'}, 'tr': {'ACOUSTIC DIAGNOSTICS': 'AKUSTİK TANI', 'Motor assessment': 'Motor değerlendirmesi', 'Analyze recorded motor sound using the frozen Motor Signature V1.1 and normalized temporal evidence models.': 'Kaydedilen motor sesini sabitlenmiş Motor Signature V1.1 ve normalize edilmiş zamansal kanıt modelleriyle analiz edin.', 'ENGINE V1.1 · EXPERIMENTAL': 'ENGINE V1.1 · DENEYSEL', 'RECORDING INPUT': 'KAYIT GİRİŞİ', 'Upload motor recording': 'Motor kaydını yükle', 'MAX 100 MB': 'EN FAZLA 100 MB', 'Machine / asset name': 'Makine / ekipman adı', 'Drop an audio recording here': 'Ses kaydını buraya bırakın', 'or click to browse': 'veya göz atmak için tıklayın', 'Run motor assessment': 'Motor değerlendirmesini başlat', 'LOCAL RECORDS': 'YEREL KAYITLAR', 'Assessment history': 'Değerlendirme geçmişi', 'Export CSV': 'CSV dışa aktar', 'Completed assessments will be saved in this browser. Audio files are not stored in assessment history.': 'Tamamlanan değerlendirmeler bu tarayıcıya kaydedilir. Ses dosyaları değerlendirme geçmişinde saklanmaz.', 'Important engineering limitations': 'Önemli mühendislik sınırlamaları', 'This is an experimental acoustic screening tool, not a confirmed fault diagnosis.': 'Bu deneysel bir akustik tarama aracıdır; doğrulanmış bir arıza teşhisi değildir.', 'The current comparison dataset contains two healthy recordings and one faulty-labelled recording.': 'Mevcut karşılaştırma veri kümesi iki sağlıklı kayıt ve arızalı olarak etiketlenmiş bir kayıt içerir.', 'The faulty label has not been independently verified by inspection or vibration analysis.': 'Arıza etiketi inceleme veya titreşim analiziyle bağımsız olarak doğrulanmamıştır.', 'No universal alarm threshold, sensitivity, specificity, false-alarm rate or generalization performance has been established.': 'Evrensel alarm eşiği, duyarlılık, özgüllük, yanlış alarm oranı veya genelleme performansı belirlenmemiştir.', 'The Motor Anomaly Index is exploratory, not a probability. Temporal occupancy is normalized band-RMS event occupancy, not raw energy occupancy.': 'Motor Anomali İndeksi deneysel niteliktedir, olasılık değildir. Zamansal doluluk, ham enerji doluluğu değil normalize edilmiş bant-RMS olay doluluğudur.', 'File exceeds the 100 MB upload limit.': 'Dosya 100 MB yükleme sınırını aşıyor.', 'Ready for analysis': 'Analize hazır', 'Remove file': 'Dosyayı kaldır', 'Analyzing recording…': 'Kayıt analiz ediliyor…', 'ANALYSIS COMPLETE': 'ANALİZ TAMAMLANDI', 'Acoustic assessment results': 'Akustik değerlendirme sonuçları', 'Export JSON': 'JSON dışa aktar', 'Print report': 'Raporu yazdır', 'RECORDING DURATION': 'KAYIT SÜRESİ', 'ANALYZED SEGMENTS': 'ANALİZ EDİLEN BÖLÜMLER', 'SIGNATURE MEDIAN': 'İMZA MEDYANI', 'Exploratory anomaly index': 'Deneysel anomali indeksi', 'SIGNATURE P90': 'İMZA P90', '90th percentile': '90. yüzdelik dilim', 'TEMPORAL OCCUPANCY': 'ZAMANSAL DOLULUK', 'Normalized band-RMS event occupancy': 'Normalize edilmiş bant-RMS olay doluluğu', 'TEMPORAL EVENTS': 'ZAMANSAL OLAYLAR', 'Evidence comparison': 'Kanıt karşılaştırması', 'Evidence comparison returned': 'Kanıt karşılaştırması alındı', 'Motor Signature elevated': 'Motor imzası yüksek', 'Temporal evidence elevated': 'Zamansal kanıt yüksek', 'Not supplied': 'Sağlanmadı', 'Yes': 'Evet', 'No': 'Hayır', 'MEASURED ACOUSTIC FEATURES': 'ÖLÇÜLEN AKUSTİK ÖZELLİKLER', 'Feature profile': 'Özellik profili', 'No feature breakdown was returned': 'Özellik ayrıntısı döndürülmedi', 'TEMPORAL ANALYSIS': 'ZAMANSAL ANALİZ', 'Detected events': 'Algılanan olaylar', 'EVENTS': 'OLAYLAR', 'Start (s)': 'Başlangıç (s)', 'End (s)': 'Bitiş (s)', 'Duration (s)': 'Süre (s)', 'Peak': 'Tepe', 'No individual event records were returned': 'Tekil olay kayıtları döndürülmedi', 'INTERPRETATION': 'YORUMLAMA', 'Assessment report': 'Değerlendirme raporu', 'Analysis limitations': 'Analiz sınırlamaları', 'Date': 'Tarih', 'Machine': 'Makine', 'Signature median': 'İmza medyanı', 'Occupancy': 'Doluluk', 'Completed assessments': 'Tamamlanan değerlendirmeler', 'Machine name': 'Makine adı', 'Analysis failed': 'Analiz başarısız', 'Assessment completed': 'Değerlendirme tamamlandı', 'Delete assessment': 'Değerlendirmeyi sil', 'Clear history': 'Geçmişi temizle', 'Clear all assessment history? This cannot be undone.': 'Tüm değerlendirme geçmişi silinsin mi? Bu işlem geri alınamaz.'}, 'zh': {'ACOUSTIC DIAGNOSTICS': 'å£°å­¦è¯Šæ–­', 'Motor assessment': 'ç”µæœºè¯„ä¼°', 'Analyze recorded motor sound using the frozen Motor Signature V1.1 and normalized temporal evidence models.': 'ä½¿ç”¨å·²å›ºå®šçš„ Motor Signature V1.1 å’Œå½’ä¸€åŒ–æ—¶åŸŸè¯æ®æ¨¡åž‹åˆ†æžå½•åˆ¶çš„ç”µæœºå£°éŸ³ã€‚', 'ENGINE V1.1 · EXPERIMENTAL': 'å¼•æ“Ž V1.1 · å®žéªŒç‰ˆæœ¬', 'RECORDING INPUT': 'å½•éŸ³è¾“å…¥', 'Upload motor recording': 'ä¸Šä¼ ç”µæœºå½•éŸ³', 'MAX 100 MB': 'æœ€å¤§ 100 MB', 'Machine / asset name': 'æœºå™¨ / è®¾å¤‡åç§°', 'Drop an audio recording here': 'å°†éŸ³é¢‘æ–‡ä»¶æ‹–æ”¾åˆ°æ­¤å¤„', 'or click to browse': 'æˆ–ç‚¹å‡»æµè§ˆæ–‡ä»¶', 'Run motor assessment': 'è¿è¡Œç”µæœºè¯„ä¼°', 'LOCAL RECORDS': 'æœ¬åœ°è®°å½•', 'Assessment history': 'è¯„ä¼°åŽ†å²', 'Export CSV': 'å¯¼å‡º CSV', 'Completed assessments will be saved in this browser. Audio files are not stored in assessment history.': 'å·²å®Œæˆçš„è¯„ä¼°å°†ä¿å­˜åœ¨æ­¤æµè§ˆå™¨ä¸­ã€‚éŸ³é¢‘æ–‡ä»¶ä¸ä¼šå­˜å‚¨åœ¨è¯„ä¼°åŽ†å²è®°å½•ä¸­ã€‚', 'Important engineering limitations': 'é‡è¦å·¥ç¨‹é™åˆ¶', 'This is an experimental acoustic screening tool, not a confirmed fault diagnosis.': 'è¿™æ˜¯ä¸€ä¸ªå®žéªŒæ€§å£°å­¦ç­›æŸ¥å·¥å…·ï¼Œå¹¶éžç»è¿‡ç¡®è®¤çš„æ•…éšœè¯Šæ–­ã€‚', 'The current comparison dataset contains two healthy recordings and one faulty-labelled recording.': 'å½“å‰æ¯”è¾ƒæ•°æ®é›†åŒ…å«ä¸¤æ®µå¥åº·è®¾å¤‡å½•éŸ³å’Œä¸€æ®µæ ‡è®°ä¸ºæ•…éšœçš„å½•éŸ³ã€‚', 'The faulty label has not been independently verified by inspection or vibration analysis.': 'æ•…éšœæ ‡ç­¾å°šæœªé€šè¿‡è®¾å¤‡æ£€æŸ¥æˆ–æŒ¯åŠ¨åˆ†æžè¿›è¡Œç‹¬ç«‹éªŒè¯ã€‚', 'No universal alarm threshold, sensitivity, specificity, false-alarm rate or generalization performance has been established.': 'ç›®å‰å°šæœªå»ºç«‹é€šç”¨æŠ¥è­¦é˜ˆå€¼ã€çµæ•åº¦ã€ç‰¹å¼‚åº¦ã€è¯¯æŠ¥çŽ‡æˆ–æ³›åŒ–æ€§èƒ½æŒ‡æ ‡ã€‚', 'The Motor Anomaly Index is exploratory, not a probability. Temporal occupancy is normalized band-RMS event occupancy, not raw energy occupancy.': 'ç”µæœºå¼‚å¸¸æŒ‡æ•°ä»…ç”¨äºŽæŽ¢ç´¢æ€§åˆ†æžï¼Œå¹¶éžæ¦‚çŽ‡ã€‚æ—¶åŸŸå ç”¨çŽ‡æ˜¯å½’ä¸€åŒ–é¢‘å¸¦ RMS äº‹ä»¶å ç”¨çŽ‡ï¼Œè€Œä¸æ˜¯åŽŸå§‹èƒ½é‡å ç”¨çŽ‡ã€‚', 'File exceeds the 100 MB upload limit.': 'æ–‡ä»¶è¶…è¿‡ 100 MB ä¸Šä¼ é™åˆ¶ã€‚', 'Ready for analysis': 'å‡†å¤‡åˆ†æž', 'Remove file': 'ç§»é™¤æ–‡ä»¶', 'Analyzing recording…': 'æ­£åœ¨åˆ†æžå½•éŸ³â€¦', 'ANALYSIS COMPLETE': 'åˆ†æžå®Œæˆ', 'Acoustic assessment results': 'å£°å­¦è¯„ä¼°ç»“æžœ', 'Export JSON': 'å¯¼å‡º JSON', 'Print report': 'æ‰“å°æŠ¥å‘Š', 'RECORDING DURATION': 'å½•éŸ³æ—¶é•¿', 'ANALYZED SEGMENTS': 'å·²åˆ†æžç‰‡æ®µ', 'SIGNATURE MEDIAN': 'ç‰¹å¾ä¸­ä½æ•°', 'Exploratory anomaly index': 'æŽ¢ç´¢æ€§å¼‚å¸¸æŒ‡æ•°', 'SIGNATURE P90': 'ç‰¹å¾ P90', '90th percentile': 'ç¬¬ 90 ç™¾åˆ†ä½æ•°', 'TEMPORAL OCCUPANCY': 'æ—¶åŸŸå ç”¨çŽ‡', 'Normalized band-RMS event occupancy': 'å½’ä¸€åŒ–é¢‘å¸¦ RMS äº‹ä»¶å ç”¨çŽ‡', 'TEMPORAL EVENTS': 'æ—¶åŸŸäº‹ä»¶', 'Evidence comparison': 'è¯æ®æ¯”è¾ƒ', 'Evidence comparison returned': 'å·²è¿”å›žè¯æ®æ¯”è¾ƒç»“æžœ', 'Motor Signature elevated': 'ç”µæœºç‰¹å¾å‡é«˜', 'Temporal evidence elevated': 'æ—¶åŸŸè¯æ®å‡é«˜', 'Not supplied': 'æœªæä¾›', 'Yes': 'æ˜¯', 'No': 'å¦', 'MEASURED ACOUSTIC FEATURES': 'æµ‹å¾—çš„å£°å­¦ç‰¹å¾', 'Feature profile': 'ç‰¹å¾æ¦‚å†µ', 'No feature breakdown was returned': 'æœªè¿”å›žç‰¹å¾æ˜Žç»†', 'TEMPORAL ANALYSIS': 'æ—¶åŸŸåˆ†æž', 'Detected events': 'æ£€æµ‹åˆ°çš„äº‹ä»¶', 'EVENTS': 'äº‹ä»¶', 'Start (s)': 'å¼€å§‹ (ç§’)', 'End (s)': 'ç»“æŸ (ç§’)', 'Duration (s)': 'æŒç»­æ—¶é—´ (ç§’)', 'Peak': 'å³°å€¼', 'No individual event records were returned': 'æœªè¿”å›žå•ä¸ªäº‹ä»¶è®°å½•', 'INTERPRETATION': 'ç»“æžœè§£é‡Š', 'Assessment report': 'è¯„ä¼°æŠ¥å‘Š', 'Analysis limitations': 'åˆ†æžé™åˆ¶', 'Date': 'æ—¥æœŸ', 'Machine': 'æœºå™¨', 'Signature median': 'ç‰¹å¾ä¸­ä½æ•°', 'Occupancy': 'å ç”¨çŽ‡', 'Completed assessments': 'å·²å®Œæˆçš„è¯„ä¼°', 'Machine name': 'æœºå™¨åç§°', 'Analysis failed': 'åˆ†æžå¤±è´¥', 'Assessment completed': 'è¯„ä¼°å®Œæˆ'}};

Object.assign(motorPanelTranslations.fr, {
  'Possible engineering risks': 'Risques techniques possibles',
  'Recommended verification': 'Vérifications recommandées'
})
Object.assign(motorPanelTranslations.de, {
  'Possible engineering risks': 'Mögliche technische Risiken',
  'Recommended verification': 'Empfohlene Überprüfung'
})
Object.assign(motorPanelTranslations.tr, {
  'Possible engineering risks': 'Olası mühendislik riskleri',
  'Recommended verification': 'Önerilen doğrulama'
})
Object.assign(motorPanelTranslations.zh, {
  'Possible engineering risks': '可能的工程风险',
  'Recommended verification': '建议进行的验证'
})

export default function PrototypePanel({ language = 'en' }) {
  const t = (value) => motorPanelTranslations[language]?.[value] ?? value;

  const [file, setFile] = useState(null)
  const [machineName, setMachineName] = useState('')
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState(readHistory)
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef(null)

  const chooseFile = (candidate) => {
    if (!candidate) return
    if (candidate.size > 100 * 1024 * 1024) {
      setError('File exceeds the 100 MB upload limit.')
      return
    }
    setFile(candidate)
    setResult(null)
    setError('')
  }

  const analyze = async () => {
    if (!file || busy) return
    setBusy(true)
    setError('')
    setResult(null)

    try {
      const body = new FormData()
      body.append('file', file)
      const response = await fetch('/api/analyze', { method: 'POST', body })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.detail || data.error || `Analysis failed (${response.status})`)

      setResult(data)

      const signature = asObject(data.motor_signature)
      const temporal = asObject(data.temporal_analysis)
      const agreement = asObject(data.evidence_agreement)
      const item = {
        id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        createdAt: new Date().toISOString(),
        fileName: file.name,
        machineName: machineName.trim() || file.name.replace(/\.[^.]+$/, ''),
        duration: firstDefined(data.recording_duration_seconds, data.duration_seconds, data.duration),
        segments: firstDefined(data.analyzed_segment_count, data.segment_count, data.segments),
        median: firstDefined(signature.median_anomaly_index, signature.median),
        p90: firstDefined(signature.p90_anomaly_index, signature.p90),
        occupancy: firstDefined(temporal.occupancy_percent, temporal.occupancy_pct, temporal.occupancy),
        eventCount: firstDefined(temporal.event_count, temporal.events?.length, temporal.event_records?.length, data.temporal_events?.length),
        comparison: agreement.label || agreement.summary || agreement.status || data.evidence_agreement || data.comparison || 'Assessment completed',
        features: asObject(signature.features || signature.feature_medians || data.feature_medians || data.feature_summary),
        raw: data,
      }
      saveHistory(item)
      setHistory(readHistory())
    } catch (e) {
      setError(String(e.message || e))
    } finally {
      setBusy(false)
    }
  }

  const deleteAssessment = (id) => {
    const selected = readHistory().find((item) => item.id === id)
    if (!selected) return
    const label = selected.machineName || selected.fileName || 'this assessment'
    if (!window.confirm(`${t('Delete assessment')} "${label}"? This only removes its saved history entry.`)) return

    const nextHistory = readHistory().filter((item) => item.id !== id)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(nextHistory))
    setHistory(nextHistory)
    window.dispatchEvent(new Event('acoustiq-assessments-updated'))
  }

  const clearAssessmentHistory = () => {
    if (!history.length) return
    if (!window.confirm(t('Clear all assessment history? This cannot be undone.'))) return

    localStorage.setItem(STORAGE_KEY, JSON.stringify([]))
    setHistory([])
    window.dispatchEvent(new Event('acoustiq-assessments-updated'))
  }
  const exportReport = () => {
    if (!result) return
    const report = {
      product: 'ACOUSTIQ AI Motor Assessment V1',
      exported_at: new Date().toISOString(),
      machine: machineName.trim() || file?.name || 'Unassigned motor',
      source_file: file?.name,
      result,
      engineering_interpretation: engineeringInterpretation,
      limitations: [
        'Experimental acoustic screening; not a confirmed fault diagnosis.',
        'Current reference data consists of two healthy recordings and one faulty-labelled recording.',
        'The faulty label has not been independently verified by inspection or vibration analysis.',
        'No validated universal alarm threshold, sensitivity, specificity or false-alarm rate is established.',
        'Motor anomaly index is exploratory and is not a probability.',
      ],
    }
    downloadFile('acoustiq-motor-assessment.json', JSON.stringify(report, null, 2), 'application/json')
  }

  const exportHistory = () => {
    const rows = [
      ['Date', 'Machine', 'File', 'Signature median', 'Signature P90', 'Temporal occupancy %', 'Temporal events', 'Evidence comparison'],
      ...history.map((item) => [
        item.createdAt, item.machineName, item.fileName, item.median, item.p90,
        item.occupancy, item.eventCount, item.comparison,
      ]),
    ]
    const csv = rows.map((row) => row.map((value) => `"${String(value ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n')
    downloadFile('acoustiq-motor-assessment-history.csv', csv, 'text/csv;charset=utf-8')
  }

  const signature = asObject(result?.motor_signature)
  const temporal = asObject(result?.temporal_analysis)
  const agreement = asObject(result?.evidence_agreement)
  const features = asObject(signature.features || signature.feature_medians || result?.feature_medians || result?.feature_summary)
  const eventRecords = temporal.events || temporal.event_records || result?.temporal_events || []
  const events = Array.isArray(eventRecords) ? eventRecords : []
  const comparison = agreement.label || agreement.summary || agreement.status ||
    (typeof result?.evidence_agreement === 'string' ? result.evidence_agreement : null) ||
    result?.comparison || 'Not supplied'
  const occupancy = firstDefined(temporal.occupancy_percent, temporal.occupancy_pct, temporal.occupancy)
  const duration = firstDefined(result?.recording_duration_seconds, result?.duration_seconds, result?.duration)
  const segments = firstDefined(result?.analyzed_segment_count, result?.segment_count, result?.segments)
  const median = firstDefined(signature.median_anomaly_index, signature.median)
  const p90 = firstDefined(signature.p90_anomaly_index, signature.p90)
  const elevatedMotor = firstDefined(
    agreement.motor_signature_elevated,
    agreement.motor_signature?.elevated,
    signature.elevated_vs_healthy_reference,
    signature.elevated
  )
  const elevatedTemporal = firstDefined(
    agreement.temporal_elevated,
    agreement.temporal_evidence_elevated,
    agreement.temporal?.elevated,
    temporal.elevated_vs_healthy_reference,
    temporal.elevated
  )

  const temporalEventCount = firstDefined(
    temporal.event_count,
    events.length
  )

  const engineeringInterpretation = buildEngineeringInterpretation(
    signature,
    temporal,
    occupancy,
    temporalEventCount
  )

  return (
    <main className="motor-screen industrial-motor-screen">
      <section className="motor-heading">
        <div>
          <div className="dash-eyebrow"><span className="dash-live-dot" /> ACOUSTIC DIAGNOSTICS</div>
          <h1>{t('Motor assessment')}</h1>
          <p>{t('Analyze recorded motor sound using the frozen Motor Signature V1.1 and normalized temporal evidence models.')}</p>
        </div>
        <span className="motor-version">{t('ENGINE V1.1 · EXPERIMENTAL')}</span>
      </section>

      <section className="motor-upload motor-upload-pro">
        <div className="motor-section-title">
          <div><span className="dash-eyebrow">{t('RECORDING INPUT')}</span><h2>{t('Upload motor recording')}</h2></div>
          <span className="motor-file-limit">{t('MAX 100 MB')}</span>
        </div>

        <label className="motor-field-label" htmlFor="motor-machine-name">{t('Machine / asset name')}</label>
        <input id="motor-machine-name" className="motor-machine-input" value={machineName}
          onChange={(event) => setMachineName(event.target.value)} placeholder="e.g. 30 kW drive motor — Line 2" />

        <div className={`motor-dropzone ${dragging ? 'dragging' : ''}`}
          onDragOver={(event) => { event.preventDefault(); setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files?.[0]) }}
          onClick={() => inputRef.current?.click()} role="button" tabIndex={0}
          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') inputRef.current?.click() }}>
          <input ref={inputRef} type="file" accept=".wav,.m4a,.mp3,.flac,.ogg,audio/*"
            onChange={(event) => chooseFile(event.target.files?.[0])} hidden />
          <div className="motor-upload-symbol">↑</div>
          <strong>{file ? file.name : 'Drop an audio recording here'}</strong>
          <span>{file ? `${(file.size / 1024 / 1024).toFixed(2)} MB · Ready for analysis` : 'or click to browse WAV, M4A, MP3, FLAC or OGG'}</span>
          {file && <button type="button" className="motor-clear-file" onClick={(event) => { event.stopPropagation(); setFile(null); setResult(null) }}>Remove file</button>}
        </div>

        {error && <div className="motor-error">{error}</div>}
        <button className="motor-analyze-button" onClick={analyze} disabled={!file || busy}>
          {busy ? <><span className="motor-spinner" /> Analyzing recording…</> : 'Run motor assessment →'}
        </button>
        <p className="motor-privacy-note">The selected recording is sent to your local ACOUSTIQ AI service at /api/analyze. It is not sent to a cloud AI provider.</p>
      </section>

      {result && (
        <div className="motor-results">
          <section className="motor-result-banner">
            <div>
              <span className="dash-eyebrow">{t('ANALYSIS COMPLETE')}</span>
              <h2>{t('Acoustic assessment results')}</h2>
              <p>{file?.name}</p>
            </div>
            <div className="motor-report-actions">
              <button className="dash-secondary" onClick={exportReport}>{t('Export JSON')}</button>
              <button className="dash-secondary" onClick={() => window.print()}>{t('Print report')}</button>
            </div>
          </section>

          <section className="motor-metrics motor-metrics-pro">
            <Metric label="RECORDING DURATION" value={`${number(duration)} s`} />
            <Metric label="ANALYZED SEGMENTS" value={number(segments, 0)} />
            <Metric label="SIGNATURE MEDIAN" value={number(median)} detail="Exploratory anomaly index" />
            <Metric label="SIGNATURE P90" value={number(p90)} detail="90th percentile" />
            <Metric label="TEMPORAL OCCUPANCY" value={`${number(occupancy)}%`} detail="Normalized band-RMS event occupancy" />
            <Metric label="TEMPORAL EVENTS" value={number(temporal.event_count ?? events.length, 0)} />
          </section>

          <section className="motor-result-grid">
            <article className="motor-result-card">
              <span className="dash-eyebrow">EVIDENCE COMPARISON</span>
              <h3>{typeof comparison === 'string' ? comparison : 'Evidence comparison returned'}</h3>
              <p>These channels are compared with the current experimental healthy reference. This is not a universal pass/fail threshold.</p>
              <div className="motor-evidence-row">
                <span>{t('Motor Signature elevated')}</span>
                <strong>{elevatedMotor === undefined ? 'Not supplied' : elevatedMotor ? 'Yes' : 'No'}</strong>
              </div>
              <div className="motor-evidence-row">
                <span>{t('Temporal evidence elevated')}</span>
                <strong>{elevatedTemporal === undefined ? 'Not supplied' : elevatedTemporal ? 'Yes' : 'No'}</strong>
              </div>
            </article>

            <article className="motor-result-card">
              <span className="dash-eyebrow">{t('MEASURED ACOUSTIC FEATURES')}</span>
              <h3>{t('Feature profile')}</h3>
              <div className="motor-feature-chart">
                {Object.keys(features).length ? Object.entries(features).map(([key, value]) => (
                  <FeatureBar
                    key={key}
                    label={key.replaceAll('_', ' ')}
                    value={value}
                    max={Math.max(...featureMetricValues(features), 0.0001)}
                  />
                )) : <p className="dash-muted">No feature breakdown was returned.</p>}
              </div>
            </article>
          </section>

          <section className="motor-result-card motor-events-card">
            <div className="motor-section-title">
              <div><span className="dash-eyebrow">{t('TEMPORAL ANALYSIS')}</span><h3>{t('Detected events')}</h3></div>
              <span className="motor-file-limit">{events.length} EVENTS</span>
            </div>
            {events.length ? (
              <div className="motor-events-table-wrap">
                <table className="dash-table">
                  <thead><tr><th>#</th><th>{t('Start (s)')}</th><th>{t('End (s)')}</th><th>{t('Duration (s)')}</th><th>Peak</th></tr></thead>
                  <tbody>{events.map((event, index) => (
                    <tr key={`${eventValue(event, ['start_seconds', 'start_time_seconds', 'start', 'start_s', 'start_sec', 'event_start_seconds', 'start_time']) ?? index}-${index}`}>
                      <td>{index + 1}</td>
                      <td>{number(eventValue(event, ['start_seconds', 'start_time_seconds', 'start', 'start_s', 'start_sec', 'event_start_seconds', 'start_time']))}</td>
                      <td>{number(eventValue(event, ['end_seconds', 'end_time_seconds', 'end', 'end_s', 'end_sec', 'event_end_seconds', 'end_time']))}</td>
                      <td>{number(eventValue(event, ['duration_seconds', 'event_duration_seconds', 'duration', 'duration_s', 'duration_sec']))}</td>
                      <td>{number(eventValue(event, ['peak_rms', 'peak_band_rms', 'peak_event_value', 'peak_intensity', 'peak_value', 'peak_ratio', 'max_rms', 'maximum_rms', 'peak']), 4)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            ) : <p className="dash-muted">No individual event records were returned.</p>}
          </section>

          <section className="motor-result-card">
            <span className="dash-eyebrow">{t('INTERPRETATION')}</span>
            <h3>{t('Assessment report')}</h3>
            <p className="motor-interpretation">{result.interpretation || result.report || result.summary || 'Assessment completed. Review the acoustic features and temporal evidence above.'}</p>

            <h4>{t('Possible engineering risks')}</h4>
            <p className="motor-interpretation">{engineeringInterpretation.summary}</p>
            <ul className="motor-limitations">
              {engineeringInterpretation.possibleRisks.map((item, index) => (
                <li key={`risk-${index}`}>{item}</li>
              ))}
            </ul>

            <h4>{t('Recommended verification')}</h4>
            <ul className="motor-limitations">
              {engineeringInterpretation.recommendedChecks.map((item, index) => (
                <li key={`check-${index}`}>{item}</li>
              ))}
            </ul>
            <p className="motor-interpretation">{engineeringInterpretation.caution}</p>

            {Array.isArray(result.limitations) && result.limitations.length > 0 && (
              <>
                <h4>{t('Analysis limitations')}</h4>
                <ul className="motor-limitations">{result.limitations.map((item, index) => <li key={index}>{typeof item === 'string' ? item : JSON.stringify(item)}</li>)}</ul>
              </>
            )}
          </section>
        </div>
      )}

      <section className="motor-result-card motor-history-card">
        <div className="motor-section-title">
          <div><span className="dash-eyebrow">{t('LOCAL RECORDS')}</span><h2>{t('Assessment history')}</h2></div>
          <div className="motor-history-actions">
            <button className="dash-secondary" onClick={exportHistory} disabled={!history.length}>{t('Export CSV')}</button>
            <button className="motor-history-clear" onClick={clearAssessmentHistory} disabled={!history.length}>{t('Clear history')}</button>
          </div>
        </div>
        {history.length ? (
          <div className="motor-events-table-wrap">
            <table className="dash-table">
              <thead><tr><th>{t('Date')}</th><th>{t('Machine')}</th><th>{t('Signature median')}</th><th>{t('Occupancy')}</th><th>Events</th><th>{t('Actions')}</th></tr></thead>
              <tbody>{history.map((item) => (
                <tr key={item.id}>
                  <td>{new Date(item.createdAt).toLocaleString()}</td>
                  <td>{item.machineName}</td>
                  <td>{number(item.median)}</td>
                  <td>{number(item.occupancy)}%</td>
                  <td>{number(item.eventCount, 0)}</td>                  <td>
                    <button
                      type="button"
                      className="motor-history-delete"
                      onClick={() => deleteAssessment(item.id)}
                      title={t('Delete assessment')}
                      aria-label={`${t('Delete assessment')}: ${item.machineName || item.fileName}`}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                        <path d="M4 7h16M9 7V4h6v3m3 0-.8 13H6.8L6 7m4 4v5m4-5v5" />
                      </svg>
                    </button>
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="dash-muted">Completed assessments will be saved in this browser. Audio files are not stored in assessment history.</p>}
      </section>

      <section className="dash-disclaimer">
        <strong>{t('Important engineering limitations')}</strong>
        <ul>
          <li>{t('This is an experimental acoustic screening tool, not a confirmed fault diagnosis.')}</li>
          <li>{t('The current comparison dataset contains two healthy recordings and one faulty-labelled recording.')}</li>
          <li>{t('The faulty label has not been independently verified by inspection or vibration analysis.')}</li>
          <li>{t('No universal alarm threshold, sensitivity, specificity, false-alarm rate or generalization performance has been established.')}</li>
          <li>{t('The Motor Anomaly Index is exploratory, not a probability. Temporal occupancy is normalized band-RMS event occupancy, not raw energy occupancy.')}</li>
        </ul>
      </section>
    </main>
  )
}
