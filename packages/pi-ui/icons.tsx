// Unified Lucide-style linear icons (24x24 grid, 1.75 stroke, round caps/joins).
// Zero external dependencies and zero CSS data: URLs so Chord bundles cleanly.

import type { ReactNode, SVGProps } from "react";

export type IconProps = Omit<SVGProps<SVGSVGElement>, "children"> & {
	readonly size?: number;
};

function Icon({ size = 16, children, ...props }: IconProps & { readonly children: ReactNode }) {
	return (
		<svg
			aria-hidden="true"
			fill="none"
			height={size}
			stroke="currentColor"
			strokeLinecap="round"
			strokeLinejoin="round"
			strokeWidth={1.75}
			viewBox="0 0 24 24"
			width={size}
			{...props}
		>
			{children}
		</svg>
	);
}

export function PlusIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<path d="M12 5v14M5 12h14" />
		</Icon>
	);
}

export function SearchIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<circle cx="11" cy="11" r="7" />
			<path d="m20 20-3.5-3.5" />
		</Icon>
	);
}

export function InboxIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<path d="M4 13h4l2 3h4l2-3h4" />
			<path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
		</Icon>
	);
}

export function ClockIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<circle cx="12" cy="12" r="9" />
			<path d="M12 7v5l3 2" />
		</Icon>
	);
}

export function PinIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<path d="M12 17v5" />
			<path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 1 1 0 0 0 1-1V4a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v1a1 1 0 0 0 1 1 1 1 0 0 1 1 1z" />
		</Icon>
	);
}

export function MessageSquareIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
		</Icon>
	);
}

export function ArchiveIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<rect height="5" rx="1" width="20" x="2" y="3" />
			<path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" />
			<path d="M10 12h4" />
		</Icon>
	);
}

export function LayersIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<path d="m12 2 9 5-9 5-9-5 9-5z" />
			<path d="m3 12 9 5 9-5" />
			<path d="m3 17 9 5 9-5" />
		</Icon>
	);
}

export function GitBranchIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<circle cx="6" cy="6" r="2.5" />
			<circle cx="18" cy="6" r="2.5" />
			<circle cx="6" cy="18" r="2.5" />
			<path d="M6 8.5v7M18 8.5c0 4.5-6 4.5-12 7" />
		</Icon>
	);
}

export function CheckCircleIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<circle cx="12" cy="12" r="9" />
			<path d="m8.5 12.2 2.4 2.4 4.8-4.8" />
		</Icon>
	);
}

export function AlertCircleIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<circle cx="12" cy="12" r="9" />
			<path d="M12 8v4M12 16h.01" />
		</Icon>
	);
}

export function SparklesIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<path d="M12 3l1.8 4.8L18.5 9.6l-4.7 1.8L12 16.2l-1.8-4.8L5.5 9.6l4.7-1.8z" />
			<path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" />
		</Icon>
	);
}

export function ChevronRightIcon(props: IconProps) {
	return (
		<Icon {...props}>
			<path d="m9 6 6 6-6 6" />
		</Icon>
	);
}
