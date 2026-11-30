// Loaded only in the benchmark's disposable production Node server.
globalThis.fetch = async (input) => {
  if (String(input) === "https://api.github.com/user") {
    return Response.json({ id: 1, login: "bench", name: "Benchmark", avatar_url: null });
  }
  throw new Error("Unexpected outbound benchmark request");
};
