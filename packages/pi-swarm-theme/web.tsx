import { defineFacet } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import { useEffect } from "react";
import "./theme.css";

const SESSIONS_KEY = "zzk.swarm-theme.fold.sessions";
const PINNED_KEY = "zzk.swarm-theme.fold.pinned";

const CHAT_ICON = `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H8l-4 4V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2z"/></svg>`;
const PIN_ICON = `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>`;
const CHEVRON_ICON = `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>`;

function isChinese(): boolean {
	const lang = (document.documentElement.lang || navigator.language || "").toLowerCase();
	return lang.startsWith("zh");
}

function readFold(key: string): boolean {
	try {
		return window.localStorage.getItem(key) === "1";
	} catch {
		return false;
	}
}

function writeFold(key: string, folded: boolean): void {
	try {
		if (folded) window.localStorage.setItem(key, "1");
		else window.localStorage.removeItem(key);
	} catch {
		// Ignore storage quota / privacy mode errors.
	}
}

function syncSessionsSection(section: HTMLElement): void {
	const places = section.querySelector<HTMLElement>("[data-coding-places]");
	let header = section.querySelector<HTMLButtonElement>("[data-st-sessions-fold]");
	if (places === null) {
		header?.remove();
		return;
	}
	const count = places.querySelectorAll('[data-coding-item-of="session"]').length;
	const labelText = isChinese() ? "会话" : "Sessions";
	const folded = readFold(SESSIONS_KEY);
	section.toggleAttribute("data-st-sessions-collapsed", folded);

	if (header === null) {
		header = document.createElement("button");
		header.type = "button";
		header.dataset.stSessionsFold = "";
		header.innerHTML = `<span data-st-fold-icon="">${CHAT_ICON}</span><span data-st-fold-name=""></span><span data-st-fold-count=""></span><span data-st-fold-chevron="">${CHEVRON_ICON}</span>`;
		header.addEventListener("click", () => {
			const next = !readFold(SESSIONS_KEY);
			writeFold(SESSIONS_KEY, next);
			section.toggleAttribute("data-st-sessions-collapsed", next);
			header?.setAttribute("aria-expanded", String(!next));
		});
		section.prepend(header);
	}
	header.setAttribute("aria-expanded", String(!folded));
	const nameEl = header.querySelector("[data-st-fold-name]");
	if (nameEl !== null && nameEl.textContent !== labelText) nameEl.textContent = labelText;
	const countEl = header.querySelector("[data-st-fold-count]");
	const countStr = count > 0 ? String(count) : "";
	if (countEl !== null && countEl.textContent !== countStr) countEl.textContent = countStr;
}

function syncPinnedSection(pinned: HTMLElement): void {
	const label = pinned.querySelector<HTMLElement>("[data-coding-pinned-label]");
	if (label === null) return;
	const count = pinned.querySelectorAll("[data-coding-pinned-item]").length;
	const folded = readFold(PINNED_KEY);
	pinned.toggleAttribute("data-st-pinned-collapsed", folded);

	if (label.dataset.stBound !== "1") {
		label.dataset.stBound = "1";
		label.setAttribute("role", "button");
		label.setAttribute("tabindex", "0");
		const pinIcon = document.createElement("span");
		pinIcon.dataset.stPinnedIcon = "";
		pinIcon.innerHTML = PIN_ICON;
		label.prepend(pinIcon);

		const meta = document.createElement("span");
		meta.dataset.stPinnedCount = "";
		label.append(meta);

		const chevron = document.createElement("span");
		chevron.dataset.stPinnedChevron = "";
		chevron.innerHTML = CHEVRON_ICON;
		label.append(chevron);

		const toggle = () => {
			const next = !readFold(PINNED_KEY);
			writeFold(PINNED_KEY, next);
			pinned.toggleAttribute("data-st-pinned-collapsed", next);
			label.setAttribute("aria-expanded", String(!next));
		};
		label.addEventListener("click", toggle);
		label.addEventListener("keydown", (event) => {
			if (event.key === "Enter" || event.key === " ") {
				event.preventDefault();
				toggle();
			}
		});
	}
	const countEl = label.querySelector("[data-st-pinned-count]");
	const countStr = count > 0 ? String(count) : "";
	if (countEl !== null && countEl.textContent !== countStr) countEl.textContent = countStr;
	label.setAttribute("aria-expanded", String(!folded));
}

function SidebarSectionsHold() {
	useEffect(() => {
		let frame = 0;
		const sync = () => {
			frame = 0;
			for (const section of document.querySelectorAll<HTMLElement>('[data-coding-section="pi.coding.places"]')) {
				syncSessionsSection(section);
			}
			for (const pinned of document.querySelectorAll<HTMLElement>("[data-coding-pinned]")) {
				syncPinnedSection(pinned);
			}
		};
		const schedule = () => {
			if (frame !== 0) return;
			frame = window.requestAnimationFrame(sync);
		};
		sync();
		const observer = new MutationObserver(schedule);
		observer.observe(document.body, { childList: true, subtree: true });
		return () => {
			observer.disconnect();
			if (frame !== 0) window.cancelAnimationFrame(frame);
			for (const el of document.querySelectorAll("[data-st-sessions-fold]")) el.remove();
			for (const el of document.querySelectorAll("[data-st-pinned-icon],[data-st-pinned-count],[data-st-pinned-chevron]")) {
				el.remove();
			}
			for (const el of document.querySelectorAll("[data-st-bound]")) {
				delete (el as HTMLElement).dataset.stBound;
			}
			for (const el of document.querySelectorAll("[data-st-sessions-collapsed]")) {
				el.removeAttribute("data-st-sessions-collapsed");
			}
			for (const el of document.querySelectorAll("[data-st-pinned-collapsed]")) {
				el.removeAttribute("data-st-pinned-collapsed");
			}
		};
	}, []);
	return null;
}

export default defineFacet((_host, self) => {
	pageHold(self, SidebarSectionsHold);
});
