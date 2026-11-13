process.on("message", (message) => {
  if (message?.type !== "ganger_frame") return;
  process.send?.(message);
});
