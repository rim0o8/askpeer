import { expect, it } from "vitest";
import { deploy } from "../scripts/deploy.js";

it.each(["migration", "query", "missing trigger", "malformed output", "ready"])("gates the publish command on schema readiness: %s", (stage) => {
  const commands: string[] = [];
  const run = (args: string[]) => {
    const command = args[0] === "d1" ? args[1]! : args[0]!;
    commands.push(command);
    if ((command === "migrations" && stage === "migration") || (command === "execute" && stage === "query")) throw Error("fixture");
    if (stage === "malformed output") return "";
    return JSON.stringify([{ success: true, results: [{ ready: Number(stage === "ready") }] }]);
  };
  if (stage === "ready") {
    deploy(run);
    expect(commands).toEqual(["migrations", "execute", "deploy"]);
  } else {
    expect(() => deploy(run)).toThrow();
    expect(commands).toEqual(stage === "migration" ? ["migrations"] : ["migrations", "execute"]);
  }
});
