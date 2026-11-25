export type MaybeAsync<F> = F extends (...args: infer P) => infer R ? (...args: P) => R | Promise<R> : never

/**
 * Cast a data as any.
 * Used to bypass type checks only for checked types (like fastify schema verified).
 * @param data anything
 * @returns data as any
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function checked<T>(data: T): any {
// eslint-disable-next-line @typescript-eslint/no-explicit-any
    return data as any
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CheckedAny = any
