/**
 * Keep the color theme in sync with the system preference.
 *
 * Radix Colors switches to its dark scales under a `.dark` class rather than a media query,
 * so the class is toggled on the root element.
 *
 * @post the root element has the `dark` class exactly when the system prefers a dark scheme
 */
export function followSystemTheme(): void {
    const query = window.matchMedia("(prefers-color-scheme: dark)")
    const apply = () => {
        document.documentElement.classList.toggle("dark", query.matches)
    }

    apply()
    query.addEventListener("change", apply)
}
