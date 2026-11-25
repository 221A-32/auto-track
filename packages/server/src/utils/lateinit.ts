export function lateinit<This extends object, V>(
    _: ClassAccessorDecoratorTarget<This, V>,
    ctx: ClassAccessorDecoratorContext<This, V>
): ClassAccessorDecoratorResult<This, V> {
    const store = new WeakMap<This, V>()
    return {
        get() {
            if (!store.has(this)) {
                throw new Error(`lateinit property ${String(ctx.name)} has not been initialized`)
            }
            return store.get(this) as V
        },
        set(v) {
            store.set(this, v)
        }
    }
}
