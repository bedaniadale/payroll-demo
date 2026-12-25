/**
 * Semantic icon registry.
 *
 * Screens refer to icons by meaning ("headcount", "payroll") rather than by
 * glyph, so the underlying icon set can change without touching every page.
 * `resolveIcon` lets any prop typed as ReactNode accept a registry key, which
 * keeps call sites terse: `icon="headcount"` instead of `icon={<Users .../>}`.
 */

import React from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  Ban,
  Banknote,
  BarChart3,
  Book,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  CreditCard,
  Database,
  FileText,
  Files,
  Flag,
  FolderOpen,
  Gauge,
  History,
  Info,
  Inbox,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  Mail,
  Menu,
  Minus,
  Moon,
  PartyPopper,
  PenLine,
  Power,
  Receipt,
  Save,
  Scale,
  Search,
  Settings,
  Sun,
  Timer,
  TrendingDown,
  TrendingUp,
  Trash2,
  TreePalm,
  Upload,
  User,
  UserRound,
  Users,
  X,
} from 'lucide-react';

export const ICONS = {
  /* navigation */
  dashboard: LayoutDashboard,
  attendance: Timer,
  requests: PenLine,
  payslips: Receipt,
  profile: UserRound,
  approvals: ListChecks,
  team: Users,
  import: Upload,
  logs: FileText,
  employees: Files,
  payroll: Scale,
  settings: Settings,

  /* status + feedback */
  success: CheckCircle2,
  error: Ban,
  info: Info,
  warning: AlertTriangle,
  check: Check,
  close: X,
  celebrate: PartyPopper,

  /* domain */
  present: User,
  headcount: Users,
  clock: Clock,
  timer: Timer,
  late: Timer,
  absent: X,
  flag: Flag,
  leave: TreePalm,
  calendar: CalendarDays,
  holiday: CalendarDays,
  building: Building2,
  receipt: Receipt,
  card: CreditCard,
  money: Banknote,
  calculator: Scale,
  document: FileText,
  documents: FolderOpen,
  archive: Archive,
  storage: Database,
  inbox: Inbox,
  mail: Mail,
  history: History,
  audit: History,
  book: Book,
  key: KeyRound,
  save: Save,
  trash: Trash2,
  search: Search,
  gauge: Gauge,
  chart: BarChart3,

  /* directional */
  arrowRight: ArrowRight,
  arrowLeft: ArrowLeft,
  sortAsc: ArrowUp,
  sortDesc: ArrowDown,
  trendUp: TrendingUp,
  trendDown: TrendingDown,
  minus: Minus,
  chevronDown: ChevronDown,
  chevronRight: ChevronRight,

  /* chrome */
  menu: Menu,
  power: Power,
  moon: Moon,
  sun: Sun,
} as const;

export type IconName = keyof typeof ICONS;

export function isIconName(value: unknown): value is IconName {
  return typeof value === 'string' && value in ICONS;
}

export function Icon({
  name,
  size = 16,
  strokeWidth = 2,
  className,
}: {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  const Glyph = ICONS[name];
  return <Glyph size={size} strokeWidth={strokeWidth} className={className} aria-hidden />;
}

/**
 * Accepts either a registry key or arbitrary content, so component props stay
 * ReactNode while still supporting the shorthand.
 */
export function resolveIcon(icon: React.ReactNode, size = 16, strokeWidth = 2): React.ReactNode {
  return isIconName(icon) ? <Icon name={icon} size={size} strokeWidth={strokeWidth} /> : icon;
}
