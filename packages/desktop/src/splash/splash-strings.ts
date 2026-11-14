// The splash shows before the app's bundle and its i18n resources load, so the main
// process keeps its own copy of these few strings. Locales match the app's.
export type SplashLocale = "ar" | "en" | "es" | "fr" | "ja" | "ko" | "pt-BR" | "ru" | "zh-CN";

export const SPLASH_LOCALES: readonly SplashLocale[] = [
  "ar",
  "en",
  "es",
  "fr",
  "ja",
  "ko",
  "pt-BR",
  "ru",
  "zh-CN",
];

type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };

export interface SplashStrings {
  openingBoard: string;
  checkingAgents: string;
  /** `{count}` is the number of running jobs. */
  pickingUpJobs: PluralForms;
  /** `{name}` is the project's folder name. */
  openingProject: string;
  noteStart: string;
  noteEnd: string;
  failedService: string;
  failedWindow: string;
  failedTimeout: string;
  close: string;
  showDetails: string;
}

export const SPLASH_STRINGS: Record<SplashLocale, SplashStrings> = {
  en: {
    openingBoard: "Opening your board",
    checkingAgents: "Checking your agents",
    pickingUpJobs: {
      one: "Picking up {count} running job",
      other: "Picking up {count} running jobs",
    },
    openingProject: "Opening {name}",
    noteStart: "Coding agents working side by side",
    noteEnd: "Keys stay on this PC",
    failedService: "Ganger could not start the service that runs your agents.",
    failedWindow: "Ganger could not load its window.",
    failedTimeout: "Ganger is taking too long to open.",
    close: "Close",
    showDetails: "Show details",
  },
  ar: {
    openingBoard: "جارٍ فتح لوحتك",
    checkingAgents: "جارٍ التحقق من وكلائك",
    pickingUpJobs: {
      zero: "جارٍ استئناف {count} مهمة قيد التشغيل",
      one: "جارٍ استئناف مهمة واحدة قيد التشغيل",
      two: "جارٍ استئناف مهمتين قيد التشغيل",
      few: "جارٍ استئناف {count} مهام قيد التشغيل",
      many: "جارٍ استئناف {count} مهمة قيد التشغيل",
      other: "جارٍ استئناف {count} مهمة قيد التشغيل",
    },
    openingProject: "جارٍ فتح {name}",
    noteStart: "وكلاء برمجة يعملون جنبًا إلى جنب",
    noteEnd: "المفاتيح تبقى على هذا الكمبيوتر",
    failedService: "تعذّر على Ganger تشغيل الخدمة التي تشغّل وكلاءك.",
    failedWindow: "تعذّر على Ganger تحميل نافذته.",
    failedTimeout: "يستغرق Ganger وقتًا طويلًا جدًا ليفتح.",
    close: "إغلاق",
    showDetails: "عرض التفاصيل",
  },
  es: {
    openingBoard: "Abriendo tu tablero",
    checkingAgents: "Comprobando tus agentes",
    pickingUpJobs: {
      one: "Retomando {count} trabajo en curso",
      other: "Retomando {count} trabajos en curso",
    },
    openingProject: "Abriendo {name}",
    noteStart: "Agentes de código trabajando en paralelo",
    noteEnd: "Las claves se quedan en este PC",
    failedService: "Ganger no ha podido iniciar el servicio que ejecuta tus agentes.",
    failedWindow: "Ganger no ha podido cargar su ventana.",
    failedTimeout: "Ganger está tardando demasiado en abrirse.",
    close: "Cerrar",
    showDetails: "Ver detalles",
  },
  fr: {
    openingBoard: "Ouverture de votre tableau",
    checkingAgents: "Vérification de vos agents",
    pickingUpJobs: {
      one: "Reprise de {count} tâche en cours",
      other: "Reprise de {count} tâches en cours",
    },
    openingProject: "Ouverture de {name}",
    noteStart: "Des agents de code qui travaillent côte à côte",
    noteEnd: "Les clés restent sur ce PC",
    failedService: "Ganger n'a pas pu démarrer le service qui fait tourner vos agents.",
    failedWindow: "Ganger n'a pas pu charger sa fenêtre.",
    failedTimeout: "Ganger met trop de temps à s'ouvrir.",
    close: "Fermer",
    showDetails: "Afficher les détails",
  },
  ja: {
    openingBoard: "ボードを開いています",
    checkingAgents: "エージェントを確認しています",
    pickingUpJobs: {
      other: "実行中のジョブ {count} 件を再開しています",
    },
    openingProject: "{name} を開いています",
    noteStart: "コーディングエージェントが並んで作業",
    noteEnd: "キーはこの PC に保存されます",
    failedService: "エージェントを動かすサービスを Ganger が起動できませんでした。",
    failedWindow: "Ganger がウィンドウを読み込めませんでした。",
    failedTimeout: "Ganger の起動に時間がかかりすぎています。",
    close: "閉じる",
    showDetails: "詳細を表示",
  },
  ko: {
    openingBoard: "보드를 여는 중",
    checkingAgents: "에이전트를 확인하는 중",
    pickingUpJobs: {
      other: "실행 중인 작업 {count}개를 이어받는 중",
    },
    openingProject: "{name} 여는 중",
    noteStart: "나란히 일하는 코딩 에이전트",
    noteEnd: "키는 이 PC에만 보관됩니다",
    failedService: "Ganger가 에이전트를 실행하는 서비스를 시작하지 못했습니다.",
    failedWindow: "Ganger가 창을 불러오지 못했습니다.",
    failedTimeout: "Ganger를 여는 데 시간이 너무 오래 걸립니다.",
    close: "닫기",
    showDetails: "세부 정보 보기",
  },
  "pt-BR": {
    openingBoard: "Abrindo seu quadro",
    checkingAgents: "Verificando seus agentes",
    pickingUpJobs: {
      one: "Retomando {count} tarefa em andamento",
      other: "Retomando {count} tarefas em andamento",
    },
    openingProject: "Abrindo {name}",
    noteStart: "Agentes de código trabalhando lado a lado",
    noteEnd: "As chaves ficam neste PC",
    failedService: "O Ganger não conseguiu iniciar o serviço que executa seus agentes.",
    failedWindow: "O Ganger não conseguiu carregar a janela.",
    failedTimeout: "O Ganger está demorando demais para abrir.",
    close: "Fechar",
    showDetails: "Mostrar detalhes",
  },
  ru: {
    openingBoard: "Открываем вашу доску",
    checkingAgents: "Проверяем ваших агентов",
    pickingUpJobs: {
      one: "Продолжаем {count} задачу в работе",
      few: "Продолжаем {count} задачи в работе",
      many: "Продолжаем {count} задач в работе",
      other: "Продолжаем {count} задачи в работе",
    },
    openingProject: "Открываем {name}",
    noteStart: "Агенты для кода работают бок о бок",
    noteEnd: "Ключи остаются на этом ПК",
    failedService: "Ganger не удалось запустить службу, которая выполняет ваших агентов.",
    failedWindow: "Ganger не удалось загрузить своё окно.",
    failedTimeout: "Ganger открывается слишком долго.",
    close: "Закрыть",
    showDetails: "Подробности",
  },
  "zh-CN": {
    openingBoard: "正在打开你的看板",
    checkingAgents: "正在检查你的智能体",
    pickingUpJobs: {
      other: "正在接续 {count} 个运行中的任务",
    },
    openingProject: "正在打开 {name}",
    noteStart: "编程智能体并肩工作",
    noteEnd: "密钥只保存在这台电脑上",
    failedService: "Ganger 无法启动运行智能体的服务。",
    failedWindow: "Ganger 无法加载窗口。",
    failedTimeout: "Ganger 打开的时间太长了。",
    close: "关闭",
    showDetails: "显示详情",
  },
};

export type SplashLanguage = "system" | SplashLocale;

export function parseSplashLanguage(value: unknown): SplashLanguage | null {
  if (value === "system") return "system";
  return typeof value === "string" && (SPLASH_LOCALES as readonly string[]).includes(value)
    ? (value as SplashLocale)
    : null;
}

const REGIONAL_LANGUAGE_LOCALES: Readonly<Record<string, SplashLocale>> = {
  ar: "ar",
  en: "en",
  es: "es",
  fr: "fr",
  ja: "ja",
  ko: "ko",
  ru: "ru",
};

/** The same choice the app's i18n makes, so the splash and the window agree. */
export function resolveSplashLocale(
  language: SplashLanguage | null,
  systemLocales: readonly string[],
): SplashLocale {
  if (language && language !== "system") return language;
  for (const locale of systemLocales) {
    const normalized = locale.toLowerCase();
    const baseLanguage = normalized.split("-", 1)[0];
    const regionalLocale = REGIONAL_LANGUAGE_LOCALES[baseLanguage];
    if (regionalLocale) return regionalLocale;
    if (normalized === "pt" || normalized === "pt-br") return "pt-BR";
    if (normalized === "zh" || normalized === "zh-cn" || normalized.startsWith("zh-hans")) {
      return "zh-CN";
    }
  }
  return "en";
}

export function formatPickingUpJobs(
  strings: SplashStrings,
  locale: SplashLocale,
  count: number,
): string {
  const rule = new Intl.PluralRules(locale).select(count);
  const template = strings.pickingUpJobs[rule] ?? strings.pickingUpJobs.other;
  return template.replace("{count}", new Intl.NumberFormat(locale).format(count));
}
