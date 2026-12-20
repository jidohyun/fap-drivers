// One thread has two listener slots. Either handle can outlive its turn.
let inbox = "open";
let controls = "open";
let steerBell = "old";
let controlBell = "old";
let successor = false;
let joinedInbox = false;
let joinedControls = false;
export function closeInbox() {
  if (joinedInbox) return;
  if (inbox !== "open") {
    joinedInbox = true;
    return;
  }
  inbox = "draining";
  steerBell = "none";
}
export function closeControls() {
  if (joinedControls) return;
  if (controls !== "open") {
    joinedControls = true;
    return;
  }
  controls = "draining";
  controlBell = "none";
}
export function watchFailsInbox() {
  if (inbox !== "open") return;
  inbox = "watchFailed";
}
export function continueInbox() {
  if (inbox !== "watchFailed") return;
  inbox = "drainingAfterError";
  steerBell = "none";
}
export function completeInbox() {
  if (inbox === "draining") inbox = "done";
}
export function failInbox() {
  if (inbox === "draining" || inbox === "drainingAfterError") inbox = "failed";
}
export function watchFailsControls() {
  if (controls !== "open") return;
  controls = "watchFailed";
}
export function continueControls() {
  if (controls !== "watchFailed") return;
  controls = "drainingAfterError";
  controlBell = "none";
}
export function completeControls() {
  if (controls === "draining") controls = "done";
}
export function failControls() {
  if (controls === "draining" || controls === "drainingAfterError") controls = "failed";
}
const settled = () =>
  (inbox === "done" || inbox === "failed") && (controls === "done" || controls === "failed");
export function handoff() {
  if (successor || !settled()) return;
  successor = true;
  steerBell = "new";
  controlBell = "new";
}
export const reachable = () => !successor || (steerBell === "new" && controlBell === "new");
export const drained = () => !successor || settled();
export const noOldInbox = () => inbox === "open" || inbox === "watchFailed" || steerBell !== "old";
export const noOldControls = () =>
  controls === "open" || controls === "watchFailed" || controlBell !== "old";
