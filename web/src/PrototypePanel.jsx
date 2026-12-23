const copy = {
  en: {
    eyebrow: 'ACOUSTIC DIAGNOSTICS',
    title: 'Motor Intelligence',
    description: 'Motor Signature V1.1 and normalized temporal evidence are retained as the validated analysis baseline.',
    status: 'Cloud assessment service unavailable',
    message: 'The cloud motor-assessment service is not currently connected to this workspace. Recording upload and analysis are temporarily disabled. No audio has been uploaded, processed, or stored.',
    note: 'Your validated algorithms, thresholds, reference data and previous assessment outputs have not been changed.'
  },
  fr: {
    eyebrow: 'DIAGNOSTICS ACOUSTIQUES',
    title: 'Intelligence moteur',
    description: 'Motor Signature V1.1 et les preuves temporelles normalisées restent la base d’analyse validée.',
    status: 'Service d’évaluation cloud indisponible',
    message: 'Le service cloud d’évaluation des moteurs n’est actuellement pas connecté à cet espace de travail. Le téléversement et l’analyse des enregistrements sont temporairement désactivés. Aucun fichier audio n’a été envoyé, traité ou enregistré.',
    note: 'Les algorithmes validés, les seuils, les données de référence et les résultats antérieurs n’ont pas été modifiés.'
  },
  zh: {
    eyebrow: '声学诊断',
    title: '电机智能分析',
    description: 'Motor Signature V1.1 和归一化时域证据仍作为已验证的分析基线保留。',
    status: '云端评估服务暂不可用',
    message: '此工作区目前尚未连接云端电机评估服务。录音上传和分析功能暂时停用。没有音频被上传、处理或存储。',
    note: '已验证的算法、阈值、参考数据和既有评估结果均未更改。'
  },
  de: {
    eyebrow: 'AKUSTISCHE DIAGNOSTIK',
    title: 'Motorintelligenz',
    description: 'Motor Signature V1.1 und normalisierte zeitliche Evidenz bleiben die validierte Analysegrundlage.',
    status: 'Cloud-Bewertungsdienst nicht verfügbar',
    message: 'Der cloudbasierte Motorbewertungsdienst ist derzeit nicht mit diesem Arbeitsbereich verbunden. Das Hochladen und Analysieren von Aufnahmen ist vorübergehend deaktiviert. Es wurden keine Audiodaten hochgeladen, verarbeitet oder gespeichert.',
    note: 'Validierte Algorithmen, Schwellenwerte, Referenzdaten und frühere Bewertungsergebnisse wurden nicht verändert.'
  },
  tr: {
    eyebrow: 'AKUSTİK TANI',
    title: 'Motor Zekâsı',
    description: 'Motor Signature V1.1 ve normalize edilmiş zamansal kanıtlar doğrulanmış analiz temeli olarak korunmaktadır.',
    status: 'Bulut değerlendirme hizmeti kullanılamıyor',
    message: 'Bulut motor değerlendirme hizmeti şu anda bu çalışma alanına bağlı değil. Kayıt yükleme ve analiz geçici olarak devre dışıdır. Hiçbir ses dosyası yüklenmedi, işlenmedi veya saklanmadı.',
    note: 'Doğrulanmış algoritmalar, eşikler, referans verileri ve önceki değerlendirme çıktıları değiştirilmedi.'
  }
};

export default function PrototypePanel({ language = 'en' }) {
  const text = copy[language] || copy.en;
  return (
    <div className="ac-page motor-panel">
      <section className="ac-asset-heading">
        <div>
          <div className="ac-page-eyebrow">{text.eyebrow}</div>
          <h2>{text.title}</h2>
          <p>{text.description}</p>
        </div>
      </section>
      <section className="card" role="status" aria-live="polite">
        <div className="ac-page-eyebrow">{text.status}</div>
        <p>{text.message}</p>
        <p className="muted small">{text.note}</p>
      </section>
    </div>
  );
}
