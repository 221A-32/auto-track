/**
 * Join class names, skipping the ones that are not set.
 *
 * @param names class names, where a missing one is `undefined`, `null`, `false` or empty
 * @returns the remaining names separated by spaces
 */
export function classes(...names: (string | false | null | undefined)[]): string {
    return names.filter(Boolean).join(" ")
}
