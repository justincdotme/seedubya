import { Station } from "../station/station";
import { createWorker } from "./app";
import { remoteKeys } from "./auth";

export default createWorker(remoteKeys);
export { Station };
