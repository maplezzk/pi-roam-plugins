import type { HTMLAttributes, ReactNode } from "react";
import styles from "./primitives.module.css";

export type BadgeTone = "neutral" | "blue" | "jade" | "amber" | "red" | "indigo";
export type StatusState = "idle" | "unread" | "ok" | "warning" | "failed";

function cx(...names: readonly (string | undefined | false)[]) {
	return names.filter(Boolean).join(" ");
}

export function Card({
	className,
	children,
	...rest
}: HTMLAttributes<HTMLDivElement> & { readonly children: ReactNode }) {
	return (
		<div className={cx(styles.card, className)} {...rest}>
			{children}
		</div>
	);
}

export function SectionHeader({
	className,
	title,
	trailing,
}: {
	readonly className?: string;
	readonly title: ReactNode;
	readonly trailing?: ReactNode;
}) {
	return (
		<div className={cx(styles.sectionHeader, className)}>
			<span>{title}</span>
			{trailing}
		</div>
	);
}

export function Badge({
	tone = "neutral",
	className,
	children,
}: {
	readonly tone?: BadgeTone;
	readonly className?: string;
	readonly children: ReactNode;
}) {
	return (
		<span className={cx(styles.badge, className)} data-tone={tone}>
			{children}
		</span>
	);
}

export function CountPill({
	className,
	children,
}: {
	readonly className?: string;
	readonly children: ReactNode;
}) {
	return <span className={cx(styles.countPill, className)}>{children}</span>;
}

export function StatusDot({
	state = "idle",
	label,
	className,
}: {
	readonly state?: StatusState;
	readonly label?: string;
	readonly className?: string;
}) {
	return (
		<span
			aria-label={label}
			className={cx(styles.dot, className)}
			data-state={state}
			role={label ? "status" : undefined}
		/>
	);
}

export function FourDotSpinner({
	label = "Working",
	className,
}: {
	readonly label?: string;
	readonly className?: string;
}) {
	return (
		<span aria-label={label} className={cx(styles.spinner, className)} role="status">
			<i />
			<i />
			<i />
			<i />
		</span>
	);
}

export function Divider({ className }: { readonly className?: string }) {
	return <hr className={cx(styles.divider, className)} />;
}

export function EmptyState({
	icon,
	title,
	description,
	className,
}: {
	readonly icon?: ReactNode;
	readonly title: ReactNode;
	readonly description?: ReactNode;
	readonly className?: string;
}) {
	return (
		<div className={cx(styles.emptyState, className)}>
			{icon}
			<div>{title}</div>
			{description ? <div>{description}</div> : null}
		</div>
	);
}
