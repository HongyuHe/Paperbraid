#!/usr/bin/env node
let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  const codex = process.argv.includes("exec");
  if (input.includes("simulate a failure")) {
    console.error("Fixture provider failed.");
    process.exit(1);
  }
  if (input.includes("wait until cancelled")) {
    setTimeout(() => {}, 60000);
    return;
  }
  let images = 0;
  if (!codex)
    images = JSON.parse(input).message.content.filter(
      (c) => c.type === "image" && c.source.data.length > 0,
    ).length;
  else images = process.argv.filter((a) => a === "--image").length;
  const answer = `Fixture answer from ${codex ? "Codex" : "Claude"} with ${images} image(s).`;
  console.log(
    JSON.stringify(
      codex
        ? {
            type: "item.completed",
            item: { type: "agent_message", text: answer },
          }
        : { type: "result", is_error: false, result: answer },
    ),
  );
});
