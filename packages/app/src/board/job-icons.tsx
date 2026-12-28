import {
  ArrowRight,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  ExternalLink,
  GitBranch,
  GitCompare,
  Eye,
  Globe,
  Lock,
  Paperclip,
  PanelRight,
  Pencil,
  RefreshCw,
  RotateCcw,
  Smartphone,
  Square,
  SquareTerminal,
  Wrench,
  X,
} from "lucide-react-native";
import { withUnistyles } from "react-native-unistyles";
import type { Theme } from "@/styles/theme";

const THEMED = {
  arrowRight: withUnistyles(ArrowRight),
  check: withUnistyles(Check),
  back: withUnistyles(ChevronLeft),
  branch: withUnistyles(GitBranch),
  chevron: withUnistyles(ChevronRight),
  columns: withUnistyles(Columns2),
  external: withUnistyles(ExternalLink),
  review: withUnistyles(GitCompare),
  eye: withUnistyles(Eye),
  job: withUnistyles(Bot),
  globe: withUnistyles(Globe),
  lock: withUnistyles(Lock),
  paperclip: withUnistyles(Paperclip),
  panel: withUnistyles(PanelRight),
  pencil: withUnistyles(Pencil),
  reload: withUnistyles(RefreshCw),
  rollBack: withUnistyles(RotateCcw),
  phone: withUnistyles(Smartphone),
  stop: withUnistyles(Square),
  terminal: withUnistyles(SquareTerminal),
  tool: withUnistyles(Wrench),
  cross: withUnistyles(X),
};

export type JobIconName = keyof typeof THEMED;
export type JobIconTone =
  | "foreground"
  | "secondary"
  | "muted"
  | "accent"
  | "onAccent"
  | "success"
  | "warning"
  | "danger";

const TONES: Record<JobIconTone, (theme: Theme) => { color: string }> = {
  foreground: (theme) => ({ color: theme.colors.foreground }),
  secondary: (theme) => ({ color: theme.colors.foregroundSecondary }),
  muted: (theme) => ({ color: theme.colors.foregroundMuted }),
  accent: (theme) => ({ color: theme.colors.accent }),
  onAccent: (theme) => ({ color: theme.colors.accentForeground }),
  success: (theme) => ({ color: theme.colors.statusDotSuccess }),
  warning: (theme) => ({ color: theme.colors.statusDotWarning }),
  danger: (theme) => ({ color: theme.colors.statusDotDanger }),
};

/** A Lucide icon in one of the theme's text colours, so it follows light and dark. */
export function JobIcon({
  name,
  size,
  tone = "secondary",
  strokeWidth = 1.9,
}: {
  name: JobIconName;
  size: number;
  tone?: JobIconTone;
  strokeWidth?: number;
}) {
  const Icon = THEMED[name];
  return <Icon size={size} strokeWidth={strokeWidth} uniProps={TONES[tone]} />;
}
