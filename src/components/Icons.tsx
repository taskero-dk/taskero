import type { ItemType } from "skole-parser";
import type { ComponentChildren } from "preact";

export interface IconProps {
  class?: string;
}

function SvgIcon({
  class: className = "h-5 w-5",
  children,
}: {
  class?: string;
  children: ComponentChildren;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      class={className}
    >
      {children}
    </svg>
  );
}

function pathIcon(d: string | readonly string[]) {
  const list = typeof d === "string" ? [d] : d;
  return ({ class: c }: IconProps) => (
    <SvgIcon class={c}>
      {list.map((p) => (
        <path key={p} d={p} />
      ))}
    </SvgIcon>
  );
}

export function TaskeroMarkIcon({ class: className = "h-6 w-6" }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.15}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      class={className}
    >
      <path d="M9.5 6V4.5a2.5 2.5 0 0 1 5 0V6" />
      <path d="M5 10.5A4.5 4.5 0 0 1 9.5 6h5A4.5 4.5 0 0 1 19 10.5V19a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 19Z" />
      <path d="M8.5 10.5h7" />
      <path d="M8.5 21.5v-5A1.5 1.5 0 0 1 10 15h4a1.5 1.5 0 0 1 1.5 1.5v5" />
    </svg>
  );
}

export const BackpackIcon = pathIcon([
  "M4 10a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V10Z",
  "M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2",
  "M8 21v-5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v5",
  "M8 10h8",
]);

export function InboxIcon({ class: c }: IconProps) {
  return (
    <SvgIcon class={c}>
      <polyline points="22 12 16 12 14 15 10 15 8 12 2 12" />
      <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11Z" />
    </SvgIcon>
  );
}

export function CalendarIcon({ class: c }: IconProps) {
  return (
    <SvgIcon class={c}>
      <rect width="18" height="18" x="3" y="4" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01" />
    </SvgIcon>
  );
}

export function ShieldLockIcon({ class: c }: IconProps) {
  return (
    <SvgIcon class={c}>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
      <rect width="6" height="5" x="9" y="11" rx="1" />
      <path d="M10 11V9a2 2 0 1 1 4 0v2" />
    </SvgIcon>
  );
}

export function SunIcon({ class: c }: IconProps) {
  return (
    <SvgIcon class={c}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </SvgIcon>
  );
}

export const MoonIcon = pathIcon("M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z");

export const RefreshIcon = pathIcon([
  "M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8",
  "M3 3v5h5",
  "M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16",
  "M16 16h5v5",
]);

export const FlaskIcon = pathIcon([
  "M10 2v7.527a2 2 0 0 1-.211.896L4.72 20.55a1 1 0 0 0 .9 1.45h12.76a1 1 0 0 0 .9-1.45l-5.069-10.127A2 2 0 0 1 14 9.527V2",
  "M8.5 2h7M7 16h10",
]);

export function CheckCircleIcon({ class: c }: IconProps) {
  return (
    <SvgIcon class={c}>
      <circle cx="12" cy="12" r="9" />
      <path d="m9 12 2 2 4-4" />
    </SvgIcon>
  );
}

export function CameraIcon({ class: c }: IconProps) {
  return (
    <SvgIcon class={c}>
      <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z" />
      <circle cx="12" cy="13" r="3" />
    </SvgIcon>
  );
}

export const UtensilsIcon = pathIcon([
  "M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2",
  "M7 2v20",
  "M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7",
]);

export function ClipboardListIcon({ class: c }: IconProps) {
  return (
    <SvgIcon class={c}>
      <rect width="8" height="4" x="8" y="2" rx="1" />
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
      <path d="M12 11h4M12 16h4M8 11h.01M8 16h.01" />
    </SvgIcon>
  );
}

export const CheckIcon = pathIcon("M20 6 9 17l-5-5");
export const XIcon = pathIcon(["M18 6 6 18", "m6 6 12 12"]);

export function EyeIcon({ class: c }: IconProps) {
  return (
    <SvgIcon class={c}>
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </SvgIcon>
  );
}

export const CakeIcon = pathIcon([
  "M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8",
  "M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1",
  "M2 21h20M7 8v3m5-3v3m5-3v3M7 4h.01M12 4h.01M17 4h.01",
]);

export function CreditCardIcon({ class: c }: IconProps) {
  return (
    <SvgIcon class={c}>
      <rect width="20" height="14" x="2" y="5" rx="2" />
      <path d="M2 10h20" />
    </SvgIcon>
  );
}

export const FileCheckIcon = pathIcon([
  "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z",
  "M14 2v4a2 2 0 0 0 2 2h4",
  "m9 15 2 2 4-4",
]);

export const AlertTriangleIcon = pathIcon([
  "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z",
  "M12 9v4M12 17h.01",
]);

export function BusIcon({ class: c }: IconProps) {
  return (
    <SvgIcon class={c}>
      <path d="M8 6v6m7-6v6M2 12h19.6M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3m4 0h5" />
      <circle cx="7" cy="18" r="2" />
      <circle cx="16" cy="18" r="2" />
    </SvgIcon>
  );
}

export function GiftIcon({ class: c }: IconProps) {
  return (
    <SvgIcon class={c}>
      <rect x="3" y="8" width="18" height="4" rx="1" />
      <path d="M12 8v13m7-9v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5" />
    </SvgIcon>
  );
}

export function MapPinIcon({ class: c }: IconProps) {
  return (
    <SvgIcon class={c}>
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
      <circle cx="12" cy="10" r="3" />
    </SvgIcon>
  );
}

export const MessageCircleIcon = pathIcon("M7.9 20A9 9 0 1 0 4 16.1L2 22Z");
export const ExternalLinkIcon = pathIcon([
  "M15 3h6v6",
  "M10 14 21 3",
  "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6",
]);
export const ChevronDownIcon = pathIcon("m6 9 6 6 6-6");
export const ChevronUpIcon = pathIcon("m18 15-6-6-6 6");
export const ChevronRightIcon = pathIcon("m9 18 6-6-6-6");

export const BellOffIcon = pathIcon([
  "M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5",
  "M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7",
  "M10.3 21a1.94 1.94 0 0 0 3.4 0",
  "m2 2 20 20",
]);

export const BellIcon = pathIcon([
  "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9",
  "M10.3 21a1.94 1.94 0 0 0 3.4 0",
]);

export const PaperclipIcon = pathIcon(
  "m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48",
);

export function UsersIcon({ class: c }: IconProps) {
  return (
    <SvgIcon class={c}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m18 0v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
      <circle cx="9" cy="7" r="4" />
    </SvgIcon>
  );
}

export const BookOpenIcon = pathIcon([
  "M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z",
  "M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z",
]);

export const SparklesIcon = pathIcon(
  "m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3L12 3Z",
);

export function SmartphoneIcon({ class: c }: IconProps) {
  return (
    <SvgIcon class={c}>
      <rect width="14" height="20" x="5" y="2" rx="2" />
      <path d="M12 18h.01" />
    </SvgIcon>
  );
}

export function GlobeIcon({ class: c }: IconProps) {
  return (
    <SvgIcon class={c}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20" />
    </SvgIcon>
  );
}

export function CpuIcon({ class: c }: IconProps) {
  return (
    <SvgIcon class={c}>
      <rect width="16" height="16" x="4" y="4" rx="2" />
      <rect width="6" height="6" x="9" y="9" rx="1" />
      <path d="M15 2v2m0 16v2M2 15h2M2 9h2m16 6h2m-2-6h2M9 2v2m0 16v2" />
    </SvgIcon>
  );
}

export const TrashIcon = pathIcon([
  "M3 6h18",
  "M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6",
  "M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2",
]);

export const FileTextIcon = pathIcon([
  "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z",
  "M14 2v4a2 2 0 0 0 2 2h4",
  "M10 9H8m8 4H8m8 4H8",
]);

export const ArrowRightIcon = pathIcon(["M5 12h14", "m12 5 7 7-7 7"]);

export const FlagIcon = pathIcon([
  "M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z",
  "M4 22v-7",
]);

export const FilterIcon = pathIcon("M22 3H2l8 9.46V19l4 2v-8.54L22 3z");

export const DownloadIcon = pathIcon([
  "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4",
  "M7 10l5 5 5-5",
  "M12 15V3",
]);

export const PlusIcon = pathIcon(["M12 5v14", "M5 12h14"]);

export function ActionTypeIcon({
  type,
  class: className = "h-[18px] w-[18px]",
}: {
  type: ItemType;
  class?: string;
}) {
  switch (type) {
    case "foedselsdag":
      return <CakeIcon class={className} />;
    case "betaling":
      return <CreditCardIcon class={className} />;
    case "svarfrist":
      return <FileCheckIcon class={className} />;
    case "aendring":
      return <AlertTriangleIcon class={className} />;
    case "tur":
      return <BusIcon class={className} />;
    default:
      return <BackpackIcon class={className} />;
  }
}

const BADGE_STYLE: Record<ItemType, string> = {
  foedselsdag: "bg-ochre-tint text-ochre-ink",
  betaling: "bg-ochre-tint text-ochre-ink",
  svarfrist: "bg-clay-tint text-clay-ink",
  aendring: "bg-clay-tint text-clay-ink",
  tur: "bg-pine-soft text-pine-soft-ink",
  husk: "bg-brand-tint text-brand-tint-ink",
};

export function ActionTypeBadge({ type }: { type: ItemType }) {
  return (
    <span
      class={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${BADGE_STYLE[type]}`}
    >
      <ActionTypeIcon type={type} class="h-[18px] w-[18px]" />
    </span>
  );
}
