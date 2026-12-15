// =============================================================================
// Q&A Dashboard — Main Controller
// =============================================================================
// Handles config management, service lifecycle, UI rendering, navigation,
// uptime tracking, analytics simulations, stats polling, and localization.
// =============================================================================

// -----------------------------------------------------------------------------
// 1. Constants & Defaults
// -----------------------------------------------------------------------------

const STORAGE_KEY = 'qa-dashboard.config';
const LANG_STORAGE_KEY = 'qa-dashboard.lang';
const MAX_LOG_LINES = 80;

const DEFAULT_CONFIG = Object.freeze({
  appName: 'Q&A Dashboard',
  port: 3000,
  host: '0.0.0.0',
  teacherPasswords: '',
  roomCode: '',
  enableTls: true,
  translateUrl: '',
  workingDirectory: '',
  dataDirectory: '',
  mode: 'development',
  enableAutoTranslate: true,
});

/** Map of status → hero button label translation key */
const HERO_BUTTON_KEYS = Object.freeze({
  stopped: 'Start Application',
  starting: 'Starting...',
  running: 'Stop Application',
  stopping: 'Stopping...',
});

// -----------------------------------------------------------------------------
// Translations Dictionary (en, pt, es, de, ja)
// -----------------------------------------------------------------------------
const TRANSLATIONS = {
  en: {
    'sidebar.system': 'SYSTEM',
    'sidebar.admin': 'Local Q&A Admin',
    'sidebar.dashboard': 'Dashboard',
    'sidebar.configuration': 'Configuration',
    'sidebar.logs': 'Activity Logs',
    'sidebar.settings': 'System Settings',
    'sidebar.language': '🌐 Language',
    'page.dashboard': 'Dashboard',
    'page.configuration': 'Configuration',
    'page.logs': 'Activity Logs',
    'page.settings': 'System Settings',
    'hero.eyebrow': 'LOCAL RUNNER',
    'hero.title': 'Manage the Q&A application',
    'hero.desc': 'Configure the classroom site, start or stop it locally, and open the teacher or student view when running.',
    'hero.pid': 'PROCESS ID',
    'hero.port': 'ACTIVE PORT',
    'hero.uptime': 'UPTIME',
    'hero.btn.stopped': 'Start Application',
    'hero.btn.starting': 'Starting...',
    'hero.btn.running': 'Stop Application',
    'hero.btn.stopping': 'Stopping...',
    'config.title': 'Application Configuration',
    'config.name': 'Application Name',
    'config.port': 'Port',
    'config.host': 'Host',
    'config.autoTranslate': 'Automatic Translation',
    'config.tls': 'Encrypted Connection (HTTPS)',
    'config.tlsHint': 'Protects the teacher password on the network. Uses a self-signed certificate, so each device shows a one-time browser warning.',
    'config.translateUrl': 'Translation Server (optional)',
    'config.roomCode': 'Class Code (optional)',
    'config.roomCodeHint': 'Students type this once per device before they can read or post. Leave empty to let anyone on the network in.',
    'analytics.db_checking': 'Database: Checking...',
    'stats.stored': 'Total in Database',
    'config.translateUrlHint': 'LibreTranslate-compatible address. Leave empty to disable translation; nothing is then sent outside this machine.',
    'config.enabled': 'Enabled',
    'config.disabled': 'Disabled',
    'config.password': 'Teacher Password',
    'config.directory': 'Working Directory',
    'config.directoryPlaceholder': 'Project directory',
    'config.passwordPlaceholder': 'Leave empty to use the generated password',
    'config.dataDirectory': 'Database Folder',
    'config.dataDirectoryHint': 'Questions are stored here and survive restarts. Leave empty to use the default folder.',
    'config.browse': 'Browse',
    'config.discard': 'Discard',
    'config.save': 'Save Settings',
    'stats.title': 'Application Data & Stats',
    'stats.devices': 'Connected Devices',
    'stats.questions': 'Total Questions',
    'stats.answered': 'Answered Questions',
    'stats.pending': 'Pending Questions',
    'stats.url': 'Server URL',
    'quick.title': 'Quick Access',
    'quick.home': 'Home Page',
    'quick.student': 'Student Portal',
    'quick.teacher': 'Teacher Dashboard',
    'exports.title': 'DATA EXPORTS',
    'exports.includeArchived': 'Include previous sessions',
    'exports.pdf': 'PDF Log',
    'exports.xls': 'XLS Log',
    'analytics.title': 'Runtime Analytics',
    'analytics.cpu': 'CPU Usage',
    'analytics.memory': 'Memory',
    'analytics.db_stable': 'Database: Responding',
    'analytics.db_disconnected': 'Database connection: Disconnected',
    'logs.title': 'Runtime Activity Logs',
    'logs.subtitle': 'System Console output',
    'logs.clear': 'Clear Logs',
    'logs.waiting': 'Waiting for application activity...',
    'pref.title': 'System Preferences',
    'pref.autostart.title': 'Auto-Start Control Panel',
    'pref.autostart.desc': 'Launch the Q&A Dashboard automatically when logging in.',
    'pref.minimize.title': 'Minimize to Tray',
    'pref.minimize.desc': 'Keep the control panel active in the system tray when closing the window.',
    'pref.debug.title': 'Development Debug Output',
    'pref.debug.desc': 'Enable debug logs in the terminal interface and activate Chromium inspection tool.',
    'footer.text': 'Control Panel'
  },
  pt: {
    'sidebar.system': 'SISTEMA',
    'sidebar.admin': 'Painel Q&A Local',
    'sidebar.dashboard': 'Painel Principal',
    'sidebar.configuration': 'Configuração',
    'sidebar.logs': 'Logs de Atividade',
    'sidebar.settings': 'Ajustes do Sistema',
    'sidebar.language': '🌐 Idioma',
    'page.dashboard': 'Painel Principal',
    'page.configuration': 'Configurações do App',
    'page.logs': 'Logs de Atividade',
    'page.settings': 'Ajustes do Sistema',
    'hero.eyebrow': 'EXECUTOR LOCAL',
    'hero.title': 'Gerenciar o Aplicativo Q&A',
    'hero.desc': 'Configure o site da sala de aula, inicie ou pare localmente e abra a visualização do professor ou aluno quando estiver rodando.',
    'hero.pid': 'ID DO PROCESSO',
    'hero.port': 'PORTA ATIVA',
    'hero.uptime': 'TEMPO ATIVO',
    'hero.btn.stopped': 'Iniciar Servidor',
    'hero.btn.starting': 'Iniciando...',
    'hero.btn.running': 'Parar Servidor',
    'hero.btn.stopping': 'Parando...',
    'config.title': 'Configurações da Aplicação',
    'config.name': 'Nome do Aplicativo',
    'config.port': 'Porta',
    'config.host': 'Host / Endereço',
    'config.autoTranslate': 'Tradução Automática',
    'config.tls': 'Conexão Criptografada (HTTPS)',
    'config.tlsHint': 'Protege a senha do professor na rede. Usa certificado autoassinado, então cada dispositivo mostra um aviso do navegador na primeira vez.',
    'config.translateUrl': 'Servidor de Tradução (opcional)',
    'config.roomCode': 'Código da Aula (opcional)',
    'config.roomCodeHint': 'O aluno digita uma vez por dispositivo antes de ler ou enviar. Deixe vazio para liberar quem estiver na rede.',
    'analytics.db_checking': 'Banco de dados: Verificando...',
    'stats.stored': 'Total no Banco de Dados',
    'config.translateUrlHint': 'Endereço compatível com LibreTranslate. Deixe vazio para desligar a tradução; nada sai desta máquina.',
    'config.enabled': 'Habilitado',
    'config.disabled': 'Desabilitado',
    'config.password': 'Senha do Professor',
    'config.directory': 'Diretório de Trabalho',
    'config.directoryPlaceholder': 'Pasta do projeto',
    'config.passwordPlaceholder': 'Deixe vazio para usar a senha gerada',
    'config.dataDirectory': 'Pasta do Banco de Dados',
    'config.dataDirectoryHint': 'As perguntas são gravadas aqui e sobrevivem a reinicializações. Deixe vazio para usar a pasta padrão.',
    'config.browse': 'Buscar',
    'config.discard': 'Descartar',
    'config.save': 'Salvar Ajustes',
    'stats.title': 'Dados & Estatísticas do Servidor',
    'stats.devices': 'Dispositivos Conectados',
    'stats.questions': 'Total de Perguntas',
    'stats.answered': 'Perguntas Respondidas',
    'stats.pending': 'Perguntas Pendentes',
    'stats.url': 'URL de Acesso do Servidor',
    'quick.title': 'Acesso Rápido',
    'quick.home': 'Página Inicial',
    'quick.student': 'Portal do Aluno',
    'quick.teacher': 'Painel do Professor',
    'exports.title': 'EXPORTAR DADOS',
    'exports.includeArchived': 'Incluir sessões anteriores',
    'exports.pdf': 'Relatório PDF',
    'exports.xls': 'Planilha XLS',
    'analytics.title': 'Métricas do Sistema',
    'analytics.cpu': 'Uso de CPU',
    'analytics.memory': 'Uso de Memória',
    'analytics.db_stable': 'Banco de dados: Respondendo',
    'analytics.db_disconnected': 'Conexão do Banco: Desconectada',
    'logs.title': 'Logs de Atividade de Execução',
    'logs.subtitle': 'Saída do console do sistema',
    'logs.clear': 'Limpar Console',
    'logs.waiting': 'Aguardando atividade da aplicação...',
    'pref.title': 'Preferências do Sistema',
    'pref.autostart.title': 'Iniciar com o Sistema',
    'pref.autostart.desc': 'Inicia o Painel de Controle do Q&A automaticamente ao ligar o computador.',
    'pref.minimize.title': 'Minimizar para a Bandeja',
    'pref.minimize.desc': 'Mantém o painel ativo em segundo plano na barra de tarefas ao fechar a janela.',
    'pref.debug.title': 'Modo de Depuração (Debug)',
    'pref.debug.desc': 'Ativa logs de depuração avançados e ferramentas de inspeção do Chromium.',
    'footer.text': 'Painel de Controle'
  },
  es: {
    'sidebar.system': 'SISTEMA',
    'sidebar.admin': 'Panel Q&A Local',
    'sidebar.dashboard': 'Panel Principal',
    'sidebar.configuration': 'Configuración',
    'sidebar.logs': 'Registros de Actividad',
    'sidebar.settings': 'Ajustes del Sistema',
    'sidebar.language': '🌐 Idioma',
    'page.dashboard': 'Panel Principal',
    'page.configuration': 'Configuración',
    'page.logs': 'Registros de Actividad',
    'page.settings': 'Ajustes del Sistema',
    'hero.eyebrow': 'EJECUTOR LOCAL',
    'hero.title': 'Gestionar la Aplicación Q&A',
    'hero.desc': 'Configure el sitio de la clase, inicie o detenga localmente y abra la vista del profesor o alumno cuando esté en ejecución.',
    'hero.pid': 'ID DEL PROCESO',
    'hero.port': 'PUERTO ACTIVO',
    'hero.uptime': 'TIEMPO ACTIVO',
    'hero.btn.stopped': 'Iniciar Servidor',
    'hero.btn.starting': 'Iniciando...',
    'hero.btn.running': 'Detener Servidor',
    'hero.btn.stopping': 'Deteniendo...',
    'config.title': 'Configuración de la Aplicación',
    'config.name': 'Nombre de la Aplicación',
    'config.port': 'Puerto',
    'config.host': 'Host / Dirección',
    'config.autoTranslate': 'Traducción Automática',
    'config.tls': 'Conexión Cifrada (HTTPS)',
    'config.tlsHint': 'Protege la contraseña del profesor en la red. Usa un certificado autofirmado, por lo que cada dispositivo muestra un aviso la primera vez.',
    'config.translateUrl': 'Servidor de Traducción (opcional)',
    'config.roomCode': 'Código de la Clase (opcional)',
    'config.roomCodeHint': 'El alumno lo escribe una vez por dispositivo antes de leer o enviar. Déjelo vacío para permitir a cualquiera en la red.',
    'analytics.db_checking': 'Base de datos: Verificando...',
    'stats.stored': 'Total en la Base de Datos',
    'config.translateUrlHint': 'Dirección compatible con LibreTranslate. Déjelo vacío para desactivar la traducción; nada sale de esta máquina.',
    'config.enabled': 'Habilitado',
    'config.disabled': 'Deshabilitado',
    'config.password': 'Contraseña del Profesor',
    'config.directory': 'Directorio de Trabajo',
    'config.directoryPlaceholder': 'Carpeta del proyecto',
    'config.passwordPlaceholder': 'Déjalo vacío para usar la contraseña generada',
    'config.dataDirectory': 'Carpeta de la Base de Datos',
    'config.dataDirectoryHint': 'Las preguntas se guardan aquí y sobreviven a los reinicios. Déjelo vacío para usar la carpeta predeterminada.',
    'config.browse': 'Buscar',
    'config.discard': 'Descartar',
    'config.save': 'Guardar Ajustes',
    'stats.title': 'Datos y Estadísticas del Servidor',
    'stats.devices': 'Dispositivos Conectados',
    'stats.questions': 'Total de Preguntas',
    'stats.answered': 'Preguntas Respondidas',
    'stats.pending': 'Preguntas Pendientes',
    'stats.url': 'URL de Acceso del Servidor',
    'quick.title': 'Acceso Rápido',
    'quick.home': 'Página de Inicio',
    'quick.student': 'Portal del Estudiante',
    'quick.teacher': 'Panel del Profesor',
    'exports.title': 'EXPORTACIÓN DE DATOS',
    'exports.includeArchived': 'Incluir sesiones anteriores',
    'exports.pdf': 'Reporte PDF',
    'exports.xls': 'Planilla XLS',
    'analytics.title': 'Métricas del Sistema',
    'analytics.cpu': 'Uso de CPU',
    'analytics.memory': 'Uso de Memoria',
    'analytics.db_stable': 'Base de datos: Respondiendo',
    'analytics.db_disconnected': 'Conexión de Base: Desconectada',
    'logs.title': 'Registros de Actividad de Ejecución',
    'logs.subtitle': 'Salida de la consola del sistema',
    'logs.clear': 'Limpar Consola',
    'logs.waiting': 'Esperando actividad de la aplicación...',
    'pref.title': 'Preferencias del Sistema',
    'pref.autostart.title': 'Iniciar con el Sistema',
    'pref.autostart.desc': 'Inicia el Panel de Control de Q&A automáticamente al encender la computadora.',
    'pref.minimize.title': 'Minimizar a la Bandeja',
    'pref.minimize.desc': 'Mantiene el panel activo en segundo plano al cerrar la ventana.',
    'pref.debug.title': 'Modo de Depuración (Debug)',
    'pref.debug.desc': 'Activa registros de depuración avanzados y herramientas de inspección.',
    'footer.text': 'Panel de Control'
  },
  de: {
    'sidebar.system': 'SYSTEM',
    'sidebar.admin': 'Lokaler Q&A Admin',
    'sidebar.dashboard': 'Dashboard',
    'sidebar.configuration': 'Konfiguration',
    'sidebar.logs': 'Aktivitätsprotokolle',
    'sidebar.settings': 'Systemeinstellungen',
    'sidebar.language': '🌐 Sprache',
    'page.dashboard': 'Dashboard',
    'page.configuration': 'Konfiguration',
    'page.logs': 'Aktivitätsprotokolle',
    'page.settings': 'Systemeinstellungen',
    'hero.eyebrow': 'LOKALER RUNNER',
    'hero.title': 'Q&A-Anwendung verwalten',
    'hero.desc': 'Konfigurieren Sie die Website des Klassenzimmers, starten oder stoppen Sie sie lokal und öffnen Sie die Lehrer- oder Schüleransicht.',
    'hero.pid': 'PROZESS ID',
    'hero.port': 'AKTIVER PORT',
    'hero.uptime': 'BETRIEBSZEIT',
    'hero.btn.stopped': 'Server Starten',
    'hero.btn.starting': 'Starten...',
    'hero.btn.running': 'Server Stoppen',
    'hero.btn.stopping': 'Stoppen...',
    'config.title': 'Anwendungskonfiguration',
    'config.name': 'Anwendungsname',
    'config.port': 'Port',
    'config.host': 'Host',
    'config.autoTranslate': 'Automatische Übersetzung',
    'config.tls': 'Verschlüsselte Verbindung (HTTPS)',
    'config.tlsHint': 'Schützt das Lehrer-Passwort im Netzwerk. Nutzt ein selbstsigniertes Zertifikat, daher zeigt jedes Gerät einmalig eine Browserwarnung.',
    'config.translateUrl': 'Übersetzungsserver (optional)',
    'config.roomCode': 'Kurscode (optional)',
    'config.roomCodeHint': 'Schüler geben ihn einmal pro Gerät ein, bevor sie lesen oder posten können. Leer lassen, um alle im Netzwerk zuzulassen.',
    'analytics.db_checking': 'Datenbank: Wird geprüft...',
    'stats.stored': 'Gesamt in der Datenbank',
    'config.translateUrlHint': 'LibreTranslate-kompatible Adresse. Leer lassen, um die Übersetzung zu deaktivieren; dann verlässt nichts diesen Rechner.',
    'config.enabled': 'Aktiviert',
    'config.disabled': 'Deaktiviert',
    'config.password': 'Lehrer-Passwort',
    'config.directory': 'Arbeitsverzeichnis',
    'config.directoryPlaceholder': 'Projektordner',
    'config.passwordPlaceholder': 'Leer lassen, um das erzeugte Passwort zu verwenden',
    'config.dataDirectory': 'Datenbankordner',
    'config.dataDirectoryHint': 'Fragen werden hier gespeichert und überstehen Neustarts. Leer lassen, um den Standardordner zu verwenden.',
    'config.browse': 'Durchsuchen',
    'config.discard': 'Verwerfen',
    'config.save': 'Einstellungen speichern',
    'stats.title': 'Anwendungsdaten & Statistiken',
    'stats.devices': 'Verbundene Geräte',
    'stats.questions': 'Fragen insgesamt',
    'stats.answered': 'Beantwortete Fragen',
    'stats.pending': 'Offene Fragen',
    'stats.url': 'Server-URL',
    'quick.title': 'Schnellzugriff',
    'quick.home': 'Startseite',
    'quick.student': 'Schülerportal',
    'quick.teacher': 'Lehrer-Dashboard',
    'exports.title': 'DATENEXPORT',
    'exports.includeArchived': 'Frühere Sitzungen einbeziehen',
    'exports.pdf': 'PDF-Protokoll',
    'exports.xls': 'XLS-Protokoll',
    'analytics.title': 'Systemmetriken',
    'analytics.cpu': 'CPU-Auslastung',
    'analytics.memory': 'Speichernutzung',
    'analytics.db_stable': 'Datenbank: Antwortet',
    'analytics.db_disconnected': 'Datenbankverbindung: Getrennt',
    'logs.title': 'Laufzeit-Aktivitätsprotokolle',
    'logs.subtitle': 'Konsolenausgabe des Systems',
    'logs.clear': 'Konsole löschen',
    'logs.waiting': 'Warten auf Anwendungsaktivität...',
    'pref.title': 'Systemeinstellungen',
    'pref.autostart.title': 'Automatischer Systemstart',
    'pref.autostart.desc': 'Q&A Dashboard beim Systemstart automatisch ausführen.',
    'pref.minimize.title': 'In System-Tray minimieren',
    'pref.minimize.desc': 'Kontrollpanel beim Schließen des Fensters im Hintergrund aktiv halten.',
    'pref.debug.title': 'Entwickler-Debug-Modus',
    'pref.debug.desc': 'Erweiterte Debug-Protokolle und Chromium-Inspektionstools aktivieren.',
    'footer.text': 'Kontrollpanel'
  },
  ja: {
    'sidebar.system': 'システム',
    'sidebar.admin': 'ローカルQ&A管理',
    'sidebar.dashboard': 'ダッシュボード',
    'sidebar.configuration': '設定',
    'sidebar.logs': '活動ログ',
    'sidebar.settings': 'システム設定',
    'sidebar.language': '🌐 言語',
    'page.dashboard': 'ダッシュボード',
    'page.configuration': 'アプリ設定',
    'page.logs': '活動ログ',
    'page.settings': 'システム設定',
    'hero.eyebrow': 'ローカルランナー',
    'hero.title': 'Q&Aアプリの管理',
    'hero.desc': '教室のサイトを設定し、ローカルで起動・停止します。実行時に教師または生徒 of 画面を開くことができます。',
    'hero.pid': 'プロセスID',
    'hero.port': '有効ポート',
    'hero.uptime': '稼働時間',
    'hero.btn.stopped': 'アプリ起動',
    'hero.btn.starting': '起動中...',
    'hero.btn.running': 'アプリ停止',
    'hero.btn.stopping': '停止中...',
    'config.title': 'アプリケーション設定',
    'config.name': 'アプリ名',
    'config.port': 'ポート',
    'config.host': 'ホスト',
    'config.autoTranslate': '自動翻訳',
    'config.tls': '暗号化接続 (HTTPS)',
    'config.tlsHint': '教師用パスワードをネットワーク上で保護します。自己署名証明書を使うため、各端末で初回に警告が表示されます。',
    'config.translateUrl': '翻訳サーバー (任意)',
    'config.roomCode': 'クラスコード (任意)',
    'config.roomCodeHint': '生徒は読み書きの前に端末ごとに一度入力します。空欄ならネットワーク上の誰でも参加できます。',
    'analytics.db_checking': 'データベース: 確認中...',
    'stats.stored': 'データベース内の合計',
    'config.translateUrlHint': 'LibreTranslate 互換のアドレス。空欄にすると翻訳は無効になり、このマシンから何も送信されません。',
    'config.enabled': '有効',
    'config.disabled': '無効',
    'config.password': '教師用パスワード',
    'config.directory': '作業ディレクトリ',
    'config.directoryPlaceholder': 'プロジェクトフォルダ',
    'config.passwordPlaceholder': '空欄のままにすると生成されたパスワードを使用します',
    'config.dataDirectory': 'データベースフォルダ',
    'config.dataDirectoryHint': '質問はここに保存され、再起動後も保持されます。空欄の場合は既定のフォルダを使用します。',
    'config.browse': '参照',
    'config.discard': '破棄',
    'config.save': '設定保存',
    'stats.title': 'サーバー情報 & 統計',
    'stats.devices': '接続デバイス数',
    'stats.questions': '質問合計',
    'stats.answered': '回答済みの質問',
    'stats.pending': '未回答の質問',
    'stats.url': 'サーバーURL',
    'quick.title': 'クイックアクセス',
    'quick.home': 'ホームページ',
    'quick.student': '生徒用ポータル',
    'quick.teacher': '教師用ダッシュボード',
    'exports.title': 'データエクスポート',
    'exports.includeArchived': '過去のセッションを含める',
    'exports.pdf': 'PDF出力',
    'exports.xls': 'Excel出力',
    'analytics.title': 'システムメトリクス',
    'analytics.cpu': 'CPU使用率',
    'analytics.memory': 'メモリ使用量',
    'analytics.db_stable': 'データベース: 応答中',
    'analytics.db_disconnected': 'DB接続状態: 切断',
    'logs.title': 'システム実行ログ',
    'logs.subtitle': 'システムコンソール出力',
    'logs.clear': 'コンソール消去',
    'logs.waiting': 'アプリの起動を待機中...',
    'pref.title': 'システム設定',
    'pref.autostart.title': '自動起動設定',
    'pref.autostart.desc': 'ログイン時にQ&Aダッシュボードを自動的に起動します。',
    'pref.minimize.title': 'システムトレイに最小化',
    'pref.minimize.desc': 'ウィンドウを閉じた後もバックグラウンドでパネルを実行し続けます。',
    'pref.debug.title': '開発デバッグ出力',
    'pref.debug.desc': 'コンソールでのデバッグログの出力を有効にし、検証ツールを有効にします。',
    'footer.text': 'コントロールパネル'
  }
};

// -----------------------------------------------------------------------------
// 2. DOM Element References
// -----------------------------------------------------------------------------

/** Safely query the DOM — returns the element or null without throwing. */
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

// Config form fields
const fields = {
  appName: $('#appName'),
  port: $('#port'),
  host: $('#host'),
  enableAutoTranslate: $('#enableAutoTranslate'),
  enableTls: $('#enableTls'),
  translateUrl: $('#translateUrl'),
  roomCode: $('#roomCode'),
  teacherPasswords: $('#teacherPasswords'),
  workingDirectory: $('#workingDirectory'),
  dataDirectory: $('#dataDirectory'),
  mode: $('#mode'),
};

// UI elements (grouped by area)
const el = {
  // Header / status indicators
  headerAction: $('#headerAction'),
  headerStatus: $('#headerStatus'),
  statusDot: $('#statusDot'),
  statusText: $('#statusText'),

  // Overview / hero card stats
  runtimeStatus: $('#runtimeStatus'),
  runtimePid: $('#runtimePid'),
  runtimePort: $('#runtimePort'),
  runtimeUptime: $('#runtimeUptime'),

  // Right sidebar extras
  runtimeUptimeDisplay: $('#runtimeUptimeDisplay'),
  connectionStatus: $('#connectionStatus'),

  // Quick-access & download buttons
  openHome: $('#openHome'),
  openStudent: $('#openStudent'),
  openTeacher: $('#openTeacher'),
  downloadLog: $('#downloadLog'),
  downloadPdf: $('#downloadPdf'),
  exportIncludeArchived: $('#exportIncludeArchived'),

  // Directory pickers
  browseWorkingDirectory: $('#browseWorkingDirectory'),
  browseDataDirectory: $('#browseDataDirectory'),

  // Settings actions
  saveSettings: $('#saveSettings'),
  discardSettings: $('#discardSettings'),
  togglePassword: $('#togglePassword'),

  // Language Select
  langSelect: $('#langSelect'),
};

// Navigation items
const navItems = $$('.nav-item');

// -----------------------------------------------------------------------------
// 3. State Management
// -----------------------------------------------------------------------------

let currentState = null;
let hasUnsavedChanges = false;
let uptimeIntervalId = null;
let statsIntervalId = null;
let currentLanguage = 'pt';

// -----------------------------------------------------------------------------
// 4. Config & Localization Management
// -----------------------------------------------------------------------------

/** Load config and language preference. */
function loadConfig() {
  const saved = window.localStorage.getItem(STORAGE_KEY);
  const config = saved
    ? { ...DEFAULT_CONFIG, ...JSON.parse(saved) }
    : { ...DEFAULT_CONFIG };

  for (const [key, input] of Object.entries(fields)) {
    if (input) input.value = String(config[key] ?? '');
  }

  // Load language preference
  currentLanguage = window.localStorage.getItem(LANG_STORAGE_KEY) || 'pt';
  if (el.langSelect) {
    el.langSelect.value = currentLanguage;
  }
  translateUI(currentLanguage);

  hasUnsavedChanges = false;
}

/** Translate all DOM elements containing data-t attributes. */
function translateUI(lang) {
  const dict = TRANSLATIONS[lang] || TRANSLATIONS.pt;

  // Placeholders are not text nodes, so the loop below never reached them and
  // every hint inside a field stayed in English whatever the language was.
  $$('[data-t-placeholder]').forEach(elem => {
    const key = elem.dataset.tPlaceholder;
    if (dict[key]) {
      elem.placeholder = dict[key];
    }
  });

  // Translate static text elements
  $$('[data-t]').forEach(elem => {
    const key = elem.dataset.t;
    if (dict[key]) {
      const textNode = [...elem.childNodes].find(n => n.nodeType === Node.TEXT_NODE);
      if (textNode) {
        textNode.textContent = dict[key];
      } else {
        const hasSvg = elem.querySelector('svg');
        if (hasSvg) {
          const span = elem.querySelector('span');
          if (span) span.textContent = dict[key];
        } else {
          elem.textContent = dict[key];
        }
      }
    }
  });

  // Translate button content in hero action
  if (currentState) {
    setButtonsForStatus(currentState.status ?? 'stopped');
  }

  // Update connection status label
  if (currentState) {
    renderConnectionStatus(currentState.status ?? 'stopped', null);
  }
}

/** Read the current form values into a config object. */
function readConfig() {
  return {
    appName: fields.appName?.value.trim() || DEFAULT_CONFIG.appName,
    port: Number(fields.port?.value || DEFAULT_CONFIG.port),
    host: fields.host?.value.trim() || DEFAULT_CONFIG.host,
    enableAutoTranslate: fields.enableAutoTranslate?.value === 'true',
    enableTls: fields.enableTls?.value !== 'false',
    translateUrl: fields.translateUrl?.value.trim() ?? '',
    // Blank means no gate; the server then lets anyone on the network in.
    roomCode: fields.roomCode?.value.trim() ?? '',
    // Blank is meaningful: the server then uses the password it generated and
    // stored on first run, which it prints to the Activity Logs.
    teacherPasswords: fields.teacherPasswords?.value.trim() ?? '',
    workingDirectory: fields.workingDirectory?.value.trim() ?? '',
    // Empty means "let the main process pick the default folder".
    dataDirectory: fields.dataDirectory?.value.trim() ?? '',
    mode: fields.mode?.value ?? DEFAULT_CONFIG.mode,
  };
}

/** Persist config to localStorage. */
function saveConfig() {
  const config = readConfig();
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  hasUnsavedChanges = false;
  return config;
}

// -----------------------------------------------------------------------------
// 5. UI Rendering Functions
// -----------------------------------------------------------------------------

/** Resolve the best base URL from a state's url list. */
function getBaseUrl(state) {
  const local = state?.urls?.find((u) => u.includes('localhost'));
  return local ?? state?.urls?.[0] ?? null;
}

/** Append route path to base URL. */
function withPath(baseUrl, route) {
  if (!baseUrl) return null;
  return `${baseUrl.replace(/\/$/, '')}${route}`;
}

/** Format duration into human-readable string. */
function formatUptime(totalSeconds) {
  const s = Math.floor(totalSeconds);
  if (s < 60) return `${s}s`;

  const minutes = Math.floor(s / 60);
  const seconds = s % 60;
  if (minutes < 60) return `${minutes}m ${seconds}s`;

  const hours = Math.floor(minutes / 60);
  const remainMinutes = minutes % 60;
  return `${hours}h ${remainMinutes}m`;
}

/** Set hero button label (localised) and enable/disable states. */
function setButtonsForStatus(status) {
  const isRunning = status === 'running';
  const isTransitioning = status === 'starting' || status === 'stopping';

  const dict = TRANSLATIONS[currentLanguage] || TRANSLATIONS.pt;

  if (el.headerAction) {
    const labelKey = `hero.btn.${status}`;
    const label = dict[labelKey] || HERO_BUTTON_KEYS[status] || HERO_BUTTON_KEYS.stopped;
    const span = el.headerAction.querySelector('span');
    if (span) {
      span.textContent = label;
    } else {
      el.headerAction.textContent = label;
    }

    // Dynamically insert/update SVG path to avoid duplicates
    let svgHtml = '';
    if (status === 'running') {
      // Stop (square) icon
      svgHtml = `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" stroke="none">
        <rect x="4" y="4" width="16" height="16" rx="2" />
      </svg>`;
    } else if (status === 'starting' || status === 'stopping') {
      // Loading spinner icon
      svgHtml = `<svg class="spinner-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" style="animation: spin 1s linear infinite">
        <circle cx="12" cy="12" r="10" opacity="0.25" stroke="currentColor"></circle>
        <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor"></path>
      </svg>`;
    } else {
      // Play (triangle) icon
      svgHtml = `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" stroke="none">
        <polygon points="6,3 20,12 6,21" />
      </svg>`;
    }

    const existingSvg = el.headerAction.querySelector('svg');
    if (existingSvg) {
      existingSvg.outerHTML = svgHtml;
    } else {
      el.headerAction.insertAdjacentHTML('afterbegin', svgHtml);
    }

    el.headerAction.disabled = isTransitioning;
  }

  // Quick-access & download buttons
  const actionButtons = [
    el.openHome,
    el.openStudent,
    el.openTeacher,
    el.downloadLog,
    el.downloadPdf,
  ];
  for (const btn of actionButtons) {
    if (btn) btn.disabled = !isRunning;
  }
}

/** Render execution logs. */
function renderLogs(logs = []) {
  const logBox = $('#logBox');
  if (!logBox) return;

  if (logs.length === 0) {
    const dict = TRANSLATIONS[currentLanguage] || TRANSLATIONS.pt;
    logBox.textContent = dict['logs.waiting'] || 'Waiting for application activity...';
    return;
  }

  logBox.textContent = logs
    .slice(-MAX_LOG_LINES)
    .map((log) => {
      const time = new Date(log.time).toLocaleTimeString();
      return `[${time}] ${log.level.toUpperCase()} ${log.message}`;
    })
    .join('\n');

  logBox.scrollTop = logBox.scrollHeight;
}

/**
 * Updates the database indicator.
 *
 * @param status   service status
 * @param healthy  true/false once /api/stats has answered — it queries the
 *                 database, so a successful response is real evidence; null
 *                 while that is still unknown.
 *
 * It previously read "Stable" whenever the process was up, which said nothing
 * about storage actually working.
 */
function renderConnectionStatus(status, healthy) {
  const dbDot = document.getElementById('dbStatusDot');
  const dbText = document.getElementById('dbStatusText');
  if (!dbDot || !dbText) return;

  const dict = TRANSLATIONS[currentLanguage] || TRANSLATIONS.pt;

  if (status !== 'running' || healthy === false) {
    dbDot.className = 'db-status-dot disconnected';
    dbText.textContent = dict['analytics.db_disconnected'] || 'Database: Disconnected';
    return;
  }

  if (healthy === null || healthy === undefined) {
    dbDot.className = 'db-status-dot checking';
    dbText.textContent = dict['analytics.db_checking'] || 'Database: Checking...';
    return;
  }

  dbDot.className = 'db-status-dot';
  dbText.textContent = dict['analytics.db_stable'] || 'Database: Responding';
}

/** Master state renderer. */
function renderState(state) {
  currentState = state;
  const status = state?.status ?? 'stopped';

  // Badge indicators
  if (el.headerStatus) el.headerStatus.className = `status-indicator ${status}`;
  if (el.statusDot) el.statusDot.className = `status-dot ${status}`;
  if (el.statusText) el.statusText.textContent = status.toUpperCase();

  // Stats boxes
  if (el.runtimeStatus) el.runtimeStatus.textContent = status.toUpperCase();
  if (el.runtimePid) el.runtimePid.textContent = state?.pid ?? '-';
  if (el.runtimePort) el.runtimePort.textContent = state?.port ?? '-';

  setButtonsForStatus(status);
  renderConnectionStatus(status, null);
  if (status !== 'running') {
    renderMetrics(null);
  }
  startStatsPolling(status);

  if (status === 'running') {
    startUptimeTimer(state?.startedAt);
  } else {
    stopUptimeTimer();
  }

  renderLogs(state?.logs ?? []);
}

// -----------------------------------------------------------------------------
// 6. Uptime, Metrics, and Stats Timers
// -----------------------------------------------------------------------------

function updateUptimeDisplay(startedAt) {
  if (!startedAt) return;

  const elapsed = (Date.now() - new Date(startedAt).getTime()) / 1000;
  const formatted = formatUptime(Math.max(0, elapsed));

  if (el.runtimeUptime) el.runtimeUptime.textContent = formatted;
  if (el.runtimeUptimeDisplay) el.runtimeUptimeDisplay.textContent = formatted;
}

function startUptimeTimer(startedAt) {
  stopUptimeTimer();
  if (!startedAt) return;

  updateUptimeDisplay(startedAt);
  uptimeIntervalId = setInterval(() => {
    updateUptimeDisplay(startedAt);
  }, 1_000);
}

function stopUptimeTimer() {
  if (uptimeIntervalId) {
    clearInterval(uptimeIntervalId);
    uptimeIntervalId = null;
  }
  if (el.runtimeUptime) el.runtimeUptime.textContent = '0s';
  if (el.runtimeUptimeDisplay) el.runtimeUptimeDisplay.textContent = '0s';
}

/**
 * Renders the CPU and memory gauges from numbers the server reports about
 * itself (/api/stats -> runtime).
 *
 * These used to be Math.random(), which looked convincing and meant nothing.
 * The values now come from process.cpuUsage() and process.memoryUsage() in the
 * process actually serving the class, so a gauge that climbs is a real signal.
 */
function renderMetrics(runtime) {
  const cpuBar = document.getElementById('cpuBar');
  const cpuValue = document.getElementById('cpuValue');
  const memoryBar = document.getElementById('memoryBar');
  const memoryValue = document.getElementById('memoryValue');

  if (!runtime) {
    if (cpuBar) cpuBar.style.width = '0%';
    if (cpuValue) cpuValue.textContent = '--';
    if (memoryBar) memoryBar.style.width = '0%';
    if (memoryValue) memoryValue.textContent = '--';
    return;
  }

  // cpuPercent is null on the first sample: a rate needs two readings.
  if (typeof runtime.cpuPercent === 'number') {
    if (cpuBar) cpuBar.style.width = `${Math.min(100, runtime.cpuPercent)}%`;
    if (cpuValue) cpuValue.textContent = `${runtime.cpuPercent.toFixed(1)}%`;
  } else {
    if (cpuBar) cpuBar.style.width = '0%';
    if (cpuValue) cpuValue.textContent = '--';
  }

  const usedMb = runtime.memoryUsedMb ?? 0;
  if (memoryValue) {
    memoryValue.textContent = `${usedMb} MB (heap ${runtime.heapUsedMb ?? 0} MB)`;
  }
  if (memoryBar) {
    // No hard ceiling exists for a plain Node process, so the bar is scaled
    // against 512 MB — comfortably above what a classroom session uses.
    memoryBar.style.width = `${Math.min(100, (usedMb / 512) * 100)}%`;
  }
}



/** Fetch stats from express server REST API when running */
function startStatsPolling(status) {
  stopStatsPolling();

  const isRunning = status === 'running';
  const mainStatDevices = document.getElementById('mainStatDevices');
  const mainStatTotalQuestions = document.getElementById('mainStatTotalQuestions');
  const mainStatAnsweredQuestions = document.getElementById('mainStatAnsweredQuestions');
  const mainStatPendingQuestions = document.getElementById('mainStatPendingQuestions');
  const mainStatServerUrl = document.getElementById('mainStatServerUrl');
  const mainStatStoredQuestions = document.getElementById('mainStatStoredQuestions');

  const updateStats = async () => {
    if (!isRunning) {
      if (mainStatDevices) mainStatDevices.textContent = '0';
      if (mainStatTotalQuestions) mainStatTotalQuestions.textContent = '0';
      if (mainStatAnsweredQuestions) mainStatAnsweredQuestions.textContent = '0';
      if (mainStatPendingQuestions) mainStatPendingQuestions.textContent = '0';
      if (mainStatServerUrl) mainStatServerUrl.textContent = '-';
      return;
    }

    const baseUrl = getBaseUrl(currentState);
    if (!baseUrl) return;

    if (mainStatServerUrl) mainStatServerUrl.textContent = baseUrl;

    try {
      const response = await fetch(`${baseUrl}/api/stats`);
      if (response.ok) {
        const stats = await response.json();
        if (mainStatDevices) mainStatDevices.textContent = String(stats.connectedClients ?? 0);
        if (mainStatTotalQuestions) mainStatTotalQuestions.textContent = String(stats.totalQuestions ?? 0);
        if (mainStatAnsweredQuestions) mainStatAnsweredQuestions.textContent = String(stats.answeredQuestions ?? 0);
        if (mainStatPendingQuestions) mainStatPendingQuestions.textContent = String(stats.pendingQuestions ?? 0);
        if (mainStatStoredQuestions) mainStatStoredQuestions.textContent = String(stats.storedQuestions ?? 0);

        renderMetrics(stats.runtime);
        // A stats response proves the database answered a query, which is a
        // real check rather than the old "process is alive, call it stable".
        renderConnectionStatus('running', true);
      } else {
        renderConnectionStatus('running', false);
      }
    } catch (err) {
      console.warn('Failed to poll stats API:', err);
      renderMetrics(null);
      renderConnectionStatus('running', false);
    }
  };

  updateStats();
  statsIntervalId = setInterval(updateStats, 2000);
}

function stopStatsPolling() {
  if (statsIntervalId) {
    clearInterval(statsIntervalId);
    statsIntervalId = null;
  }
}

// -----------------------------------------------------------------------------
// 7. Service Lifecycle Actions
// -----------------------------------------------------------------------------

async function saveAndMaybeRestart() {
  const config = saveConfig();
  const status = currentState?.status ?? 'stopped';

  if (status === 'starting' || status === 'running') {
    await window.qaDashboard.stop();
    setTimeout(async () => {
      await window.qaDashboard.start(config);
      renderState(await window.qaDashboard.getState());
    }, 700);
  } else {
    await window.qaDashboard.start(config);
    renderState(await window.qaDashboard.getState());
  }
}

async function toggleService() {
  const status = currentState?.status ?? 'stopped';

  if (hasUnsavedChanges) {
    await saveAndMaybeRestart();
  } else if (status === 'starting' || status === 'running') {
    await window.qaDashboard.stop();
    renderState(await window.qaDashboard.getState());
  } else {
    const config = readConfig();
    await window.qaDashboard.start(config);
    renderState(await window.qaDashboard.getState());
  }
}

// -----------------------------------------------------------------------------
// 8. Event Handlers
// -----------------------------------------------------------------------------

function openRoute(route) {
  const baseUrl = getBaseUrl(currentState);
  const url = withPath(baseUrl, route);
  if (url) {
    window.qaDashboard.openUrl(url);
  }
}

function bindEvents() {
  el.headerAction?.addEventListener('click', toggleService);

  el.openHome?.addEventListener('click', () => openRoute(''));
  el.openStudent?.addEventListener('click', () => openRoute('/student'));
  el.openTeacher?.addEventListener('click', () => openRoute('/teacher'));

  el.downloadLog?.addEventListener('click', async () => {
    try {
      el.downloadLog.disabled = true;
      const result = await window.qaDashboard.downloadLog({
        includeArchived: Boolean(el.exportIncludeArchived?.checked)
      });
      if (result?.success) {
        console.log('XLS Log saved successfully to:', result.filePath);
      }
    } catch (err) {
      console.error('Failed to export XLS log:', err);
    } finally {
      el.downloadLog.disabled = currentState?.status !== 'running';
    }
  });

  el.downloadPdf?.addEventListener('click', async () => {
    try {
      el.downloadPdf.disabled = true;
      const result = await window.qaDashboard.downloadPdf({
        includeArchived: Boolean(el.exportIncludeArchived?.checked)
      });
      if (result?.success) {
        console.log('PDF Log saved successfully to:', result.filePath);
      }
    } catch (err) {
      console.error('Failed to export PDF report:', err);
    } finally {
      el.downloadPdf.disabled = currentState?.status !== 'running';
    }
  });

  /** Opens the native folder picker and writes the choice into a field. */
  const bindBrowse = (button, input) => {
    button?.addEventListener('click', async () => {
      try {
        const chosen = await window.qaDashboard.browseDirectory(input?.value ?? '');
        if (chosen && input) {
          input.value = chosen;
          hasUnsavedChanges = true;
          setButtonsForStatus(currentState?.status ?? 'stopped');
        }
      } catch (err) {
        console.error('Failed to open the folder picker:', err);
      }
    });
  };

  bindBrowse(el.browseWorkingDirectory, fields.workingDirectory);
  bindBrowse(el.browseDataDirectory, fields.dataDirectory);

  el.saveSettings?.addEventListener('click', saveAndMaybeRestart);

  el.discardSettings?.addEventListener('click', () => {
    loadConfig();
    setButtonsForStatus(currentState?.status ?? 'stopped');
  });

  el.togglePassword?.addEventListener('click', () => {
    const input = fields.teacherPasswords;
    if (!input) return;

    const isHidden = input.type === 'password';
    input.type = isHidden ? 'text' : 'password';

    const btn = el.togglePassword;
    const eyeIcon = btn.querySelector('.icon-eye');
    const eyeOffIcon = btn.querySelector('.icon-eye-off');
    if (eyeIcon && eyeOffIcon) {
      eyeIcon.style.display = isHidden ? 'none' : 'block';
      eyeOffIcon.style.display = isHidden ? 'block' : 'none';
    }
  });

  // Language select change listener
  el.langSelect?.addEventListener('change', () => {
    const selectedLang = el.langSelect.value;
    window.localStorage.setItem(LANG_STORAGE_KEY, selectedLang);
    currentLanguage = selectedLang;
    translateUI(selectedLang);
  });

  // Field change tracking
  for (const input of Object.values(fields)) {
    if (!input) continue;

    const markDirty = () => {
      hasUnsavedChanges = true;
      setButtonsForStatus(currentState?.status ?? 'stopped');
    };

    input.addEventListener('input', markDirty);
    input.addEventListener('change', markDirty);
  }
}

// -----------------------------------------------------------------------------
// 9. Navigation
// -----------------------------------------------------------------------------

function initNavigation() {
  if (navItems.length === 0) return;

  navItems.forEach((item) => {
    item.addEventListener('click', (e) => {
      e.preventDefault();

      const target = item.dataset.section;
      if (!target) return;

      // Update active state on nav items
      navItems.forEach((n) => n.classList.remove('active'));
      item.classList.add('active');

      showSection(target);
    });
  });
}

function showSection(target) {
  const sections = $$('[data-section-content]');
  const pageTitle = $('#pageTitle');

  if (sections.length === 0) return;

  sections.forEach((section) => {
    const isVisible = section.dataset.sectionContent === target;
    section.style.display = isVisible ? 'block' : 'none';
  });

  // Update page title using translation keys
  if (pageTitle) {
    const dict = TRANSLATIONS[currentLanguage] || TRANSLATIONS.pt;
    const titleKey = `page.${target}`;
    pageTitle.textContent = dict[titleKey] || titleCase(target);
  }
}

// Helper to convert target to Title Case if key is missing
function titleCase(str) {
  return str.replace(/\b\w/g, c => c.toUpperCase());
}

// -----------------------------------------------------------------------------
// 10. Initialisation
// -----------------------------------------------------------------------------

/**
 * Fills the two places that show the version.
 *
 * Both used to be typed into the markup and had already drifted — the panel
 * still read v1.1.0 after the 1.2.0 bump. Electron knows its own version, so
 * ask it.
 */
async function renderAppVersion() {
  try {
    const version = await window.qaDashboard.getAppVersion();
    const sidebar = document.getElementById('sidebarVersion');
    const about = document.getElementById('aboutVersion');
    if (sidebar) sidebar.textContent = `v${version}-stable`;
    if (about) about.textContent = `v${version}`;
  } catch (err) {
    console.error('Failed to read the app version:', err);
  }
}

async function init() {
  loadConfig();
  bindEvents();
  initNavigation();
  renderAppVersion();

  window.qaDashboard.onState(renderState);
  renderState(await window.qaDashboard.getState());
}

init();
