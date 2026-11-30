// Loaded only in the benchmark's disposable production Node server.
globalThis.fetch = async (input, init) => {
  if (String(input) === "https://api.github.com/user") {
    const token = new Headers(init.headers).get("authorization");
    const id = ["Bearer synthetic", "Bearer second"].indexOf(token) + 1;
    if (id) return Response.json({ id, login: "bench" + id, name: "Benchmark " + id, avatar_url: null });
  }
  throw new Error("Unexpected outbound benchmark request");
};
