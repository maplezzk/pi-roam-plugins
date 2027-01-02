import {
	ArrowBackIcon,
	ChevronRightIcon,
	CloseSmallIcon,
	HistoryIcon,
	KeepIcon,
	RestartAltIcon,
	SearchIcon,
	SettingsIcon,
} from "@earendil-works/pi-roam/v1/web";

const ICONS = {
	search: SearchIcon,
	bookmark: KeepIcon,
	arrow: ChevronRightIcon,
	settings: SettingsIcon,
	back: ArrowBackIcon,
	history: HistoryIcon,
	clear: CloseSmallIcon,
	reset: RestartAltIcon,
} as const;

/** Decorative Elanor / `/v1/web` icons, sized by the stylesheet. */
export function Icon({ name }: { name: keyof typeof ICONS }) {
	const Component = ICONS[name];
	return <Component />;
}
