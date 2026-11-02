/**
 * Interception point of a workflow step that plugins can attach hooks to.
 */
export interface HookBus {
    /**
     * Attach a hook to this step.
     *
     * @post the hook is invoked every time this step runs, until removed via `removeHook`
     */
    addHook(/* TODO */): void

    /**
     * Detach a hook from this step.
     *
     * @pre the hook was attached via `addHook`
     * @post the hook is no longer invoked when this step runs
     */
    removeHook(/* TODO */): void
}

/**
 * All interception points, keyed by workflow step.
 */
export default { // TODO
    /** Runs after the Fastify instance is initialized */
    fastifyInitialized: {} as HookBus,

    /** Runs after the Prisma client is initialized */
    prismaInitialized: {} as HookBus,

    /** Runs after a new task is about to be created */
    taskPreCreate: {} as HookBus,

    /** Runs after a new task is created */
    taskPostCreate: {} as HookBus
}
