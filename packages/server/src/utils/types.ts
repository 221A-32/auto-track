export type MaybeAsync<F> = F extends (...args: infer P) => infer R ? (...args: P) => R | Promise<R> : never
