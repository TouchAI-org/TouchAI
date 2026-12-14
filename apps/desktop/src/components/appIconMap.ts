import type { Component } from 'vue';

import IconArrowBigUp from '~icons/lucide/arrow-big-up';
import IconArrowDown from '~icons/lucide/arrow-down';
import IconArrowLeft from '~icons/lucide/arrow-left';
import IconArrowRight from '~icons/lucide/arrow-right';
import IconArrowUp from '~icons/lucide/arrow-up';
import IconArrowUpDown from '~icons/lucide/arrow-up-down';
import IconBlocks from '~icons/lucide/blocks';
import IconBookmark from '~icons/lucide/bookmark';
import IconSkill from '~icons/lucide/box';
import IconBoxes from '~icons/lucide/boxes';
import IconBriefcase from '~icons/lucide/briefcase';
import IconBrush from '~icons/lucide/brush';
import IconBug from '~icons/lucide/bug';
import IconChartColumn from '~icons/lucide/chart-column';
import IconCheck from '~icons/lucide/check';
import IconChevronDown from '~icons/lucide/chevron-down';
import IconChevronRight from '~icons/lucide/chevron-right';
import IconChevronUp from '~icons/lucide/chevron-up';
import IconCircle from '~icons/lucide/circle';
import IconAlertCircle from '~icons/lucide/circle-alert';
import IconCheckCircle from '~icons/lucide/circle-check';
import IconXCircle from '~icons/lucide/circle-x';
import IconCopy from '~icons/lucide/copy';
import IconEnter from '~icons/lucide/corner-down-left';
import IconData from '~icons/lucide/database';
import IconDownload from '~icons/lucide/download';
import IconEraser from '~icons/lucide/eraser';
import IconExpand from '~icons/lucide/expand';
import IconLinkExternal from '~icons/lucide/external-link';
import IconShow from '~icons/lucide/eye';
import IconHide from '~icons/lucide/eye-off';
import IconFile from '~icons/lucide/file';
import IconFileArchive from '~icons/lucide/file-archive';
import IconFileAudio from '~icons/lucide/file-audio';
import IconFileCode from '~icons/lucide/file-code';
import IconFileImage from '~icons/lucide/file-image';
import IconFileJson from '~icons/lucide/file-json';
import IconFileSpreadsheet from '~icons/lucide/file-spreadsheet';
import IconFileBlank from '~icons/lucide/file-text';
import IconFileType from '~icons/lucide/file-type';
import IconFileVideo from '~icons/lucide/file-video-camera';
import IconFolderOpen from '~icons/lucide/folder-open';
import IconGithub from '~icons/lucide/github';
import IconGlobe from '~icons/lucide/globe';
import IconGridAlt from '~icons/lucide/grid-2x2';
import IconHistory from '~icons/lucide/history';
import IconImage from '~icons/lucide/image-plus';
import IconInbox from '~icons/lucide/inbox';
import IconInfoCircle from '~icons/lucide/info';
import IconKeyboard from '~icons/lucide/keyboard';
import IconLeaf from '~icons/lucide/leaf';
import IconListOrdered from '~icons/lucide/list-ordered';
import IconLoader from '~icons/lucide/loader-circle';
import IconLock from '~icons/lucide/lock';
import IconMaximize from '~icons/lucide/maximize';
import IconMenu from '~icons/lucide/menu';
import IconChatHistory from '~icons/lucide/messages-square';
import IconWindowRestore from '~icons/lucide/minimize';
import IconCompress from '~icons/lucide/minimize-2';
import IconMinus from '~icons/lucide/minus';
import IconPointer from '~icons/lucide/mouse-pointer-2';
import IconArrowUpRight from '~icons/lucide/move-up-right';
import IconNetwork from '~icons/lucide/network';
import IconPenTool from '~icons/lucide/pen-tool';
import IconPaperclip from '~icons/lucide/paperclip';
import IconEdit from '~icons/lucide/pencil';
import IconPin from '~icons/lucide/pin';
import IconPlay from '~icons/lucide/play';
import IconPlus from '~icons/lucide/plus';
import IconPresentation from '~icons/lucide/presentation';
import IconRefresh from '~icons/lucide/refresh-cw';
import IconRotateCcw from '~icons/lucide/rotate-ccw';
import IconSearch from '~icons/lucide/search';
import IconCog from '~icons/lucide/settings';
import IconShieldAlert from '~icons/lucide/shield-alert';
import IconShieldCheck from '~icons/lucide/shield-check';
import IconShieldOff from '~icons/lucide/shield-off';
import IconStop from '~icons/lucide/square';
import IconNewSession from '~icons/lucide/square-pen';
import IconTerminal from '~icons/lucide/terminal';
import IconTrash from '~icons/lucide/trash-2';
import IconError from '~icons/lucide/triangle-alert';
import IconType from '~icons/lucide/type';
import IconUndo from '~icons/lucide/undo';
import IconWandSparkles from '~icons/lucide/wand-sparkles';
import IconWifiOff from '~icons/lucide/wifi-off';
import IconWrench from '~icons/lucide/wrench';
import IconX from '~icons/lucide/x';
import IconZap from '~icons/lucide/zap';

import IconMessageCircleQuestion from './icons/TablerMessageCircleQuestion.vue';

export const appIconMap = {
    'arrow-down': IconArrowDown,
    'arrow-big-up': IconArrowBigUp,
    'arrow-left': IconArrowLeft,
    'arrow-right': IconArrowRight,
    'arrow-up': IconArrowUp,
    'arrow-up-right': IconArrowUpRight,
    brush: IconBrush,
    sort: IconArrowUpDown,
    'alert-circle': IconAlertCircle,
    bookmark: IconBookmark,
    'check-circle': IconCheckCircle,
    check: IconCheck,
    chart: IconChartColumn,
    'chevron-down': IconChevronDown,
    'chevron-right': IconChevronRight,
    'chevron-up': IconChevronUp,
    circle: IconCircle,
    close: IconX,
    compress: IconCompress,
    cursor: IconPointer,
    copy: IconCopy,
    database: IconData,
    delete: IconTrash,
    'document-text': IconFileBlank,
    download: IconDownload,
    edit: IconEdit,
    enter: IconEnter,
    eraser: IconEraser,
    expand: IconExpand,
    'exclamation-triangle': IconError,
    eye: IconShow,
    'eye-off': IconHide,
    file: IconFile,
    'file-archive': IconFileArchive,
    'file-audio': IconFileAudio,
    'file-code': IconFileCode,
    'file-image': IconFileImage,
    'file-json': IconFileJson,
    'file-spreadsheet': IconFileSpreadsheet,
    'file-type': IconFileType,
    'file-video': IconFileVideo,
    folder: IconFolderOpen,
    'folder-open': IconFolderOpen,
    'maximize-square': IconStop,
    github: IconGithub,
    'grid-alt': IconGridAlt,
    globe: IconGlobe,
    history: IconHistory,
    image: IconImage,
    inbox: IconInbox,
    'list-ul': IconMenu,
    'list-ordered': IconListOrdered,
    'chat-history': IconChatHistory,
    'message-circle-question': IconMessageCircleQuestion,
    maximize: IconMaximize,
    restore: IconWindowRestore,
    'information-circle': IconInfoCircle,
    keyboard: IconKeyboard,
    llm: IconBoxes,
    leaf: IconLeaf,
    loader: IconLoader,
    loading: IconLoader,
    lock: IconLock,
    'external-link': IconLinkExternal,
    mcp: IconBlocks,
    minimize: IconMinus,
    minus: IconMinus,
    'new-session': IconNewSession,
    network: IconNetwork,
    'pen-tool': IconPenTool,
    pin: IconPin,
    play: IconPlay,
    plus: IconPlus,
    presentation: IconPresentation,
    refresh: IconRefresh,
    'rotate-ccw': IconRotateCcw,
    search: IconSearch,
    'shield-alert': IconShieldAlert,
    'shield-check': IconShieldCheck,
    'shield-off': IconShieldOff,
    settings: IconCog,
    skill: IconSkill,
    stop: IconStop,
    terminal: IconTerminal,
    tool: IconBriefcase,
    trash: IconTrash,
    type: IconType,
    undo: IconUndo,
    'wand-sparkles': IconWandSparkles,
    'wifi-off': IconWifiOff,
    bug: IconBug,
    wrench: IconWrench,
    zap: IconZap,
    x: IconX,
    'x-circle': IconXCircle,
    'restore-square': IconCopy,
} satisfies Record<string, Component>;

export const appIconFallback = IconInfoCircle;

export type AppIconName = keyof typeof appIconMap;
