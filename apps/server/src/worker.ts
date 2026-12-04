import { createWorker } from "./worker-app.js";
import manifest from "../build/asset-manifest.json";

export { createWorker, PeerRoomDO } from "./worker-app.js";
export default createWorker(manifest);
