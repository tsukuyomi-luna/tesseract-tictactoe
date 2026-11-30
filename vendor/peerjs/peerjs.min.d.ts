import type { Peer } from "peerjs";

declare global {
	interface Window {
		peerjs: { Peer: typeof Peer };
	}
}
