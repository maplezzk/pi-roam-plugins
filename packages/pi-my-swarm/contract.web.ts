// Web-only tokens for My Swarm: the session side pane entry.

import { plugin } from "@earendil-works/pi-roam/v1/web";
import type { SwarmId } from "./contract.ts";

const mySwarmWeb = plugin("zzk.my-swarm");

/** Side pane in a session's frame (`~side/zzk.my-swarm.pane/<swarmId>` or empty for latest). */
export const SwarmPane = mySwarmWeb.sidePart<SwarmId | undefined>("pane");
