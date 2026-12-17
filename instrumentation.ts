export async function register() {
  // Written as an if-block so the edge build drops this import (it pulls in native voice modules).
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { warmUp } = await import("./lib/jobs");
    warmUp();
  }
}
