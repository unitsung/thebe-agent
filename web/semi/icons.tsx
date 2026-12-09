import React from "react";
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bell,
  BookOpen,
  Bookmark,
  Boxes,
  Brain,
  Cable,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clapperboard,
  Clock,
  Cloud,
  Code2,
  Container,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileText,
  Film,
  Filter,
  Folder,
  Globe,
  GripVertical,
  HardDrive,
  HeartPulse,
  Inbox,
  KeyRound,
  LayoutGrid,
  Link2,
  ListChecks,
  Maximize2,
  MessageSquare,
  Minimize2,
  Minus,
  Monitor,
  Music,
  Package,
  Pause,
  Pencil,
  Play,
  PlayCircle,
  Plus,
  Puzzle,
  RadioTower,
  RefreshCw,
  Router,
  Search,
  Send,
  Server,
  Settings,
  Shield,
  ShieldCheck,
  Sparkles,
  Star,
  Terminal,
  Trash2,
  User,
  Users,
  Wrench,
  X,
  Zap,
  type LucideIcon,
  type LucideProps,
} from "lucide-react";

export type SemiIconSize =
  | "inherit"
  | "extra-small"
  | "small"
  | "default"
  | "large"
  | "extra-large"
  | number
  | string;

export interface SemiIconProps extends Omit<LucideProps, "size"> {
  size?: SemiIconSize;
}

const SEMI_SIZE_MAP: Record<string, number | string> = {
  "extra-small": 12,
  small: 14,
  default: 16,
  large: 20,
  "extra-large": 24,
  inherit: "1em",
};

/** Wrap a Lucide vector icon with Semi UI `size` token compatibility. */
export function createIcon(
  IconComponent: LucideIcon
): React.ForwardRefExoticComponent<
  SemiIconProps & React.RefAttributes<SVGSVGElement>
> {
  const Wrapped = React.forwardRef<SVGSVGElement, SemiIconProps>(
    function SemiLucideIcon(
      { size = "default", strokeWidth = 1.85, className, style, ...rest },
      ref
    ) {
      const resolvedSize =
        typeof size === "string" ? (SEMI_SIZE_MAP[size] ?? size) : size;
      return (
        <IconComponent
          ref={ref}
          size={resolvedSize}
          strokeWidth={strokeWidth}
          style={{ fill: "none", ...style }}
          className={
            className
              ? `semi-icon semi-lucide-icon ${className}`
              : "semi-icon semi-lucide-icon"
          }
          aria-hidden="true"
          {...rest}
        />
      );
    }
  );
  Wrapped.displayName = `Semi(${IconComponent.displayName ?? IconComponent.name ?? "Icon"})`;
  return Wrapped;
}

export const IconActivity = /*#__PURE__*/ createIcon(Activity);
export const IconAlertTriangle = /*#__PURE__*/ createIcon(AlertTriangle);
export const IconApps = /*#__PURE__*/ createIcon(LayoutGrid);
export const IconArrowDown = /*#__PURE__*/ createIcon(ArrowDown);
export const IconArrowLeft = /*#__PURE__*/ createIcon(ArrowLeft);
export const IconArrowUp = /*#__PURE__*/ createIcon(ArrowUp);
export const IconBell = /*#__PURE__*/ createIcon(Bell);
export const IconBolt = /*#__PURE__*/ createIcon(Zap);
export const IconBook = /*#__PURE__*/ createIcon(BookOpen);
export const IconBoxes = /*#__PURE__*/ createIcon(Boxes);
export const IconCable = /*#__PURE__*/ createIcon(Cable);
export const IconClapperboard = /*#__PURE__*/ createIcon(Clapperboard);
export const IconCloud = /*#__PURE__*/ createIcon(Cloud);
export const IconContainer = /*#__PURE__*/ createIcon(Container);
export const IconDatabase = /*#__PURE__*/ createIcon(Database);
export const IconFilm = /*#__PURE__*/ createIcon(Film);
export const IconHardDrive = /*#__PURE__*/ createIcon(HardDrive);
export const IconMusic = /*#__PURE__*/ createIcon(Music);
export const IconRadioTower = /*#__PURE__*/ createIcon(RadioTower);
export const IconRouter = /*#__PURE__*/ createIcon(Router);
export const IconBookmark = /*#__PURE__*/ createIcon(Bookmark);
export const IconBrain = /*#__PURE__*/ createIcon(Brain);
export const IconCalendar = /*#__PURE__*/ createIcon(Calendar);
export const IconCalendarClock = /*#__PURE__*/ createIcon(CalendarClock);
export const IconCheckList = /*#__PURE__*/ createIcon(ListChecks);
export const IconChevronDown = /*#__PURE__*/ createIcon(ChevronDown);
export const IconChevronRight = /*#__PURE__*/ createIcon(ChevronRight);
export const IconChevronUp = /*#__PURE__*/ createIcon(ChevronUp);
export const IconClock = /*#__PURE__*/ createIcon(Clock);
export const IconClose = /*#__PURE__*/ createIcon(X);
export const IconCode = /*#__PURE__*/ createIcon(Code2);
export const IconComment = /*#__PURE__*/ createIcon(MessageSquare);
export const IconCopy = /*#__PURE__*/ createIcon(Copy);
export const IconDelete = /*#__PURE__*/ createIcon(Trash2);
export const IconDesktop = /*#__PURE__*/ createIcon(Monitor);
export const IconDownload = /*#__PURE__*/ createIcon(Download);
export const IconDrag = /*#__PURE__*/ createIcon(GripVertical);
export const IconEdit = /*#__PURE__*/ createIcon(Pencil);
export const IconExternalLink = /*#__PURE__*/ createIcon(ExternalLink);
export const IconFile = /*#__PURE__*/ createIcon(FileText);
export const IconFilter = /*#__PURE__*/ createIcon(Filter);
export const IconFolder = /*#__PURE__*/ createIcon(Folder);
export const IconGlobe = /*#__PURE__*/ createIcon(Globe);
export const IconInbox = /*#__PURE__*/ createIcon(Inbox);
export const IconKey = /*#__PURE__*/ createIcon(KeyRound);
export const IconLink = /*#__PURE__*/ createIcon(Link2);
export const IconMaximize = /*#__PURE__*/ createIcon(Maximize2);
export const IconMinimize = /*#__PURE__*/ createIcon(Minimize2);
export const IconMinus = /*#__PURE__*/ createIcon(Minus);
export const IconPackage = /*#__PURE__*/ createIcon(Package);
export const IconPause = /*#__PURE__*/ createIcon(Pause);
export const IconPlay = /*#__PURE__*/ createIcon(Play);
export const IconPlayCircle = /*#__PURE__*/ createIcon(PlayCircle);
export const IconPlus = /*#__PURE__*/ createIcon(Plus);
export const IconPulse = /*#__PURE__*/ createIcon(HeartPulse);
export const IconPuzzle = /*#__PURE__*/ createIcon(Puzzle);
export const IconRefresh = /*#__PURE__*/ createIcon(RefreshCw);
export const IconSafe = /*#__PURE__*/ createIcon(ShieldCheck);
export const IconSearch = /*#__PURE__*/ createIcon(Search);
export const IconSend = /*#__PURE__*/ createIcon(Send);
export const IconServer = /*#__PURE__*/ createIcon(Server);
export const IconSetting = /*#__PURE__*/ createIcon(Settings);
export const IconShield = /*#__PURE__*/ createIcon(Shield);
export const IconSparkles = /*#__PURE__*/ createIcon(Sparkles);
export const IconStar = /*#__PURE__*/ createIcon(Star);
export const IconTerminal = /*#__PURE__*/ createIcon(Terminal);
export const IconTickCircle = /*#__PURE__*/ createIcon(CheckCircle2);
export const IconUser = /*#__PURE__*/ createIcon(User);
export const IconUserGroup = /*#__PURE__*/ createIcon(Users);
export const IconWrench = /*#__PURE__*/ createIcon(Wrench);
