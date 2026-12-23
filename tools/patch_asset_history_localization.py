from pathlib import Path
import re

i18n_path = Path("web/src/i18n.js")
app_path = Path("web/src/App.jsx")

i18n = i18n_path.read_text(encoding="utf-8")
app = app_path.read_text(encoding="utf-8")

translations = {
    "fr": {
        "Assessment History": "Historique des évaluations",
        "Asset Register": "Registre des équipements",
        "EQUIPMENT RECORDS": "DOSSIERS DES ÉQUIPEMENTS",
        "Monitoring history": "Historique de surveillance",
        "Review recorded on-device acoustic monitoring results.": "Consultez les résultats de surveillance acoustique enregistrés sur cet appareil.",
        "Selected asset": "Équipement sélectionné",
        "ASSET REGISTER": "REGISTRE DES ÉQUIPEMENTS",
        "Registered equipment": "Équipements enregistrés",
        "ASSETS": "ÉQUIPEMENTS",
        "No equipment has been registered yet.": "Aucun équipement n’a encore été enregistré.",
        "New equipment name": "Nom du nouvel équipement",
        "Add asset": "Ajouter un équipement",
        "Add demo equipment": "Ajouter un équipement de démonstration",
        "EQUIPMENT MANAGEMENT": "GESTION DES ÉQUIPEMENTS",
        "Asset register": "Registre des équipements",
        "Register equipment, establish acoustic baselines and manage monitoring profiles.": "Enregistrez les équipements, établissez leurs références acoustiques et gérez les profils de surveillance.",
        "REGISTERED EQUIPMENT": "ÉQUIPEMENTS ENREGISTRÉS",
        "Equipment profiles": "Profils des équipements",
        "No equipment registered": "Aucun équipement enregistré",
        "Register your first machine to begin condition monitoring.": "Enregistrez votre première machine pour commencer la surveillance de son état.",
        "Demonstration equipment": "Équipement de démonstration",
        "Registered equipment": "Équipement enregistré",
        "Baseline established": "Référence établie",
        "Baseline not established": "Référence non établie",
        "BASELINE AVAILABLE": "RÉFÉRENCE DISPONIBLE",
        "SETUP REQUIRED": "CONFIGURATION REQUISE",
        "NEW EQUIPMENT": "NOUVEL ÉQUIPEMENT",
        "Register an asset": "Enregistrer un équipement",
        "Create an equipment profile before recording its normal operating sound.": "Créez un profil d’équipement avant d’enregistrer son son en fonctionnement normal.",
        "Equipment name, e.g. Main drive motor": "Nom de l’équipement, ex. moteur d’entraînement principal",
        "Monitor": "Surveiller",
        "Remove": "Supprimer"
    },
    "de": {
        "Assessment History": "Bewertungsverlauf",
        "Asset Register": "Anlagenregister",
        "EQUIPMENT RECORDS": "ANLAGENAUFZEICHNUNGEN",
        "Monitoring history": "Überwachungsverlauf",
        "Review recorded on-device acoustic monitoring results.": "Prüfen Sie die auf diesem Gerät gespeicherten Ergebnisse der akustischen Überwachung.",
        "Selected asset": "Ausgewählte Anlage",
        "ASSET REGISTER": "ANLAGENREGISTER",
        "Registered equipment": "Registrierte Anlagen",
        "ASSETS": "ANLAGEN",
        "No equipment has been registered yet.": "Es wurden noch keine Anlagen registriert.",
        "New equipment name": "Name der neuen Anlage",
        "Add asset": "Anlage hinzufügen",
        "Add demo equipment": "Demo-Anlage hinzufügen",
        "EQUIPMENT MANAGEMENT": "ANLAGENVERWALTUNG",
        "Asset register": "Anlagenregister",
        "Register equipment, establish acoustic baselines and manage monitoring profiles.": "Registrieren Sie Anlagen, erstellen Sie akustische Referenzwerte und verwalten Sie Überwachungsprofile.",
        "REGISTERED EQUIPMENT": "REGISTRIERTE ANLAGEN",
        "Equipment profiles": "Anlagenprofile",
        "No equipment registered": "Keine Anlagen registriert",
        "Register your first machine to begin condition monitoring.": "Registrieren Sie Ihre erste Maschine, um mit der Zustandsüberwachung zu beginnen.",
        "Demonstration equipment": "Demo-Anlage",
        "Registered equipment": "Registrierte Anlage",
        "Baseline established": "Referenzwert erstellt",
        "Baseline not established": "Kein Referenzwert erstellt",
        "BASELINE AVAILABLE": "REFERENZWERT VERFÜGBAR",
        "SETUP REQUIRED": "EINRICHTUNG ERFORDERLICH",
        "NEW EQUIPMENT": "NEUE ANLAGE",
        "Register an asset": "Anlage registrieren",
        "Create an equipment profile before recording its normal operating sound.": "Erstellen Sie ein Anlagenprofil, bevor Sie das normale Betriebsgeräusch aufzeichnen.",
        "Equipment name, e.g. Main drive motor": "Anlagenname, z. B. Hauptantriebsmotor",
        "Monitor": "Überwachen",
        "Remove": "Entfernen"
    },
    "tr": {
        "Assessment History": "Değerlendirme geçmişi",
        "Asset Register": "Ekipman envanteri",
        "EQUIPMENT RECORDS": "EKİPMAN KAYITLARI",
        "Monitoring history": "İzleme geçmişi",
        "Review recorded on-device acoustic monitoring results.": "Bu cihazda kaydedilen akustik izleme sonuçlarını inceleyin.",
        "Selected asset": "Seçili ekipman",
        "ASSET REGISTER": "EKİPMAN ENVANTERİ",
        "Registered equipment": "Kayıtlı ekipmanlar",
        "ASSETS": "EKİPMAN",
        "No equipment has been registered yet.": "Henüz ekipman kaydedilmedi.",
        "New equipment name": "Yeni ekipman adı",
        "Add asset": "Ekipman ekle",
        "Add demo equipment": "Demo ekipman ekle",
        "EQUIPMENT MANAGEMENT": "EKİPMAN YÖNETİMİ",
        "Asset register": "Ekipman envanteri",
        "Register equipment, establish acoustic baselines and manage monitoring profiles.": "Ekipmanları kaydedin, akustik referans değerleri oluşturun ve izleme profillerini yönetin.",
        "REGISTERED EQUIPMENT": "KAYITLI EKİPMANLAR",
        "Equipment profiles": "Ekipman profilleri",
        "No equipment registered": "Kayıtlı ekipman yok",
        "Register your first machine to begin condition monitoring.": "Durum izlemeye başlamak için ilk makinenizi kaydedin.",
        "Demonstration equipment": "Demo ekipman",
        "Registered equipment": "Kayıtlı ekipman",
        "Baseline established": "Referans değeri oluşturuldu",
        "Baseline not established": "Referans değeri oluşturulmadı",
        "BASELINE AVAILABLE": "REFERANS MEVCUT",
        "SETUP REQUIRED": "KURULUM GEREKLİ",
        "NEW EQUIPMENT": "YENİ EKİPMAN",
        "Register an asset": "Ekipman kaydet",
        "Create an equipment profile before recording its normal operating sound.": "Normal çalışma sesini kaydetmeden önce bir ekipman profili oluşturun.",
        "Equipment name, e.g. Main drive motor": "Ekipman adı, ör. ana tahrik motoru",
        "Monitor": "İzle",
        "Remove": "Kaldır"
    },
    "zh": {
        "Assessment History": "\u8bc4\u4f30\u5386\u53f2",
        "Asset Register": "\u8bbe\u5907\u767b\u8bb0",
        "EQUIPMENT RECORDS": "\u8bbe\u5907\u8bb0\u5f55",
        "Monitoring history": "\u76d1\u6d4b\u5386\u53f2",
        "Review recorded on-device acoustic monitoring results.": "\u67e5\u770b\u4fdd\u5b58\u5728\u6b64\u8bbe\u5907\u4e0a\u7684\u58f0\u5b66\u76d1\u6d4b\u7ed3\u679c\u3002",
        "Selected asset": "\u5df2\u9009\u8bbe\u5907",
        "ASSET REGISTER": "\u8bbe\u5907\u767b\u8bb0",
        "Registered equipment": "\u5df2\u767b\u8bb0\u8bbe\u5907",
        "ASSETS": "\u53f0\u8bbe\u5907",
        "No equipment has been registered yet.": "\u5c1a\u672a\u767b\u8bb0\u4efb\u4f55\u8bbe\u5907\u3002",
        "New equipment name": "\u65b0\u8bbe\u5907\u540d\u79f0",
        "Add asset": "\u6dfb\u52a0\u8bbe\u5907",
        "Add demo equipment": "\u6dfb\u52a0\u6f14\u793a\u8bbe\u5907",
        "EQUIPMENT MANAGEMENT": "\u8bbe\u5907\u7ba1\u7406",
        "Asset register": "\u8bbe\u5907\u767b\u8bb0",
        "Register equipment, establish acoustic baselines and manage monitoring profiles.": "\u767b\u8bb0\u8bbe\u5907\uff0c\u5efa\u7acb\u58f0\u5b66\u57fa\u51c6\uff0c\u5e76\u7ba1\u7406\u76d1\u6d4b\u914d\u7f6e\u6587\u4ef6\u3002",
        "REGISTERED EQUIPMENT": "\u5df2\u767b\u8bb0\u8bbe\u5907",
        "Equipment profiles": "\u8bbe\u5907\u914d\u7f6e",
        "No equipment registered": "\u5c1a\u672a\u767b\u8bb0\u8bbe\u5907",
        "Register your first machine to begin condition monitoring.": "\u767b\u8bb0\u7b2c\u4e00\u53f0\u8bbe\u5907\uff0c\u5f00\u59cb\u8bbe\u5907\u72b6\u6001\u76d1\u6d4b\u3002",
        "Demonstration equipment": "\u6f14\u793a\u8bbe\u5907",
        "Registered equipment": "\u5df2\u767b\u8bb0\u8bbe\u5907",
        "Baseline established": "\u5df2\u5efa\u7acb\u57fa\u51c6",
        "Baseline not established": "\u5c1a\u672a\u5efa\u7acb\u57fa\u51c6",
        "BASELINE AVAILABLE": "\u57fa\u51c6\u5df2\u5c31\u7eea",
        "SETUP REQUIRED": "\u9700\u8981\u8bbe\u7f6e",
        "NEW EQUIPMENT": "\u65b0\u8bbe\u5907",
        "Register an asset": "\u767b\u8bb0\u8bbe\u5907",
        "Create an equipment profile before recording its normal operating sound.": "\u5728\u5f55\u5236\u8bbe\u5907\u6b63\u5e38\u8fd0\u884c\u58f0\u97f3\u4e4b\u524d\uff0c\u8bf7\u5148\u521b\u5efa\u8bbe\u5907\u914d\u7f6e\u3002",
        "Equipment name, e.g. Main drive motor": "\u8bbe\u5907\u540d\u79f0\uff0c\u4f8b\u5982\uff1a\u4e3b\u9a71\u52a8\u7535\u673a",
        "Monitor": "\u76d1\u6d4b",
        "Remove": "\u5220\u9664"
    }
}

marker = "const assetPageTranslations = "
if marker not in i18n:
    block = "\nconst assetPageTranslations = " + repr(translations) + ";\n\n"
    anchor = "export function translate(value, language) {"
    if anchor not in i18n:
        raise SystemExit("Could not find translate() function.")
    i18n = i18n.replace(anchor, block + anchor, 1)

lookup = "assetPageTranslations[activeLanguage]?.[value] ??"
if lookup not in i18n:
    anchor = "  return uiActionTranslations[activeLanguage]?.[value] ??"
    if anchor not in i18n:
        raise SystemExit("Could not find translation return statement.")
    i18n = i18n.replace(anchor, "  return " + lookup + "\n" + anchor, 1)

# Replace hard-coded Asset Register and Assessment History text.
app = app.replace(
    "machine?.name ?? 'Selected asset'",
    "machine?.name ?? t('Selected asset')"
)

app = app.replace(
    "{machines.length} ASSETS",
    "{machines.length} {t('ASSETS')}"
)

app = re.sub(
    r"Register equipment,\s*establish acoustic baselines\s*and manage monitoring profiles\.",
    "{t('Register equipment, establish acoustic baselines and manage monitoring profiles.')}",
    app
)

app = re.sub(
    r"REGISTERED EQUIPMENT",
    "{t('REGISTERED EQUIPMENT')}",
    app
)

app = re.sub(
    r"Register your first machine\s*to begin condition monitoring\.",
    "{t('Register your first machine to begin condition monitoring.')}",
    app
)

app = re.sub(
    r"Create an equipment profile\s*before recording its\s*normal operating sound\.",
    "{t('Create an equipment profile before recording its normal operating sound.')}",
    app
)

app = re.sub(r"(?m)^(\s*)NEW EQUIPMENT\s*$", r"\1{t('NEW EQUIPMENT')}", app)
app = re.sub(r"(?m)^(\s*)Add asset\s*$", r"\1{t('Add asset')}", app)
app = re.sub(r"(?m)^(\s*)Add demo equipment\s*$", r"\1{t('Add demo equipment')}", app)

# Translate existing registered-equipment labels and dynamic status text.
app = app.replace("? 'Demonstration equipment' : 'Registered equipment'",
                  "? t('Demonstration equipment') : t('Registered equipment')")

app = app.replace(": 'Baseline not established'",
                  ": t('Baseline not established')")

app = app.replace("'BASELINE AVAILABLE' : 'SETUP REQUIRED'",
                  "t('BASELINE AVAILABLE') : t('SETUP REQUIRED')")

# Keep existing translated calls and add all required labels to the dictionary.
i18n_path.write_text(i18n, encoding="utf-8")
app_path.write_text(app, encoding="utf-8")

print("Added clean translations for Asset Register and Assessment History in EN/FR/ZH/DE/TR.")
print("Updated the visible Asset Register and History JSX labels.")