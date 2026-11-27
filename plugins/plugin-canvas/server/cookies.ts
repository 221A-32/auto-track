/** The cookie Canvas keeps the session in */
const SESSION_COOKIE = "canvas_session"

/** What a cookie value pasted without its name looks like: no `name=`, no `;`, no spaces */
const BARE_VALUE = /^[^=;\s]+=*$/

/**
 * The cookies sent to one Canvas instance, kept up to date with what Canvas sets.
 *
 * Canvas keeps the whole session in the `canvas_session` cookie and issues a new one with
 * every response; the old one stops working a while after it was issued. So the cookies
 * a user pasted only stay valid if every `Set-Cookie` is applied and saved.
 */
export class CookieJar {
    private readonly cookies = new Map<string, string>()
    private dirty = false

    /**
     * Read cookies as a user copies them from a browser:
     * - the value of a `Cookie` request header (`a=1; b=2`, with or without the `Cookie:` prefix),
     * - a Netscape `cookies.txt` export, of which only the cookies a browser would send to `host` are kept,
     * - or the bare value of the `canvas_session` cookie, the only one Canvas needs.
     *
     * @param text what the user pasted
     * @param host host name of the Canvas instance, e.g. `canvas.example.edu`
     * @returns the jar; empty if `text` holds no cookie for `host`
     */
    static parse(text: string, host: string): CookieJar {
        const jar = new CookieJar()
        const lines = text.split(/\r?\n/).map(it => it.trim()).filter(it => it !== "")

        // A cookies.txt line has 7 tab-separated fields: domain, subdomains, path, secure, expiry, name, value
        if (lines.some(it => it.split("\t").length >= 7)) {
            for (const line of lines) {
                // Browsers mark HttpOnly cookies, such as the session, with this prefix on an otherwise normal line
                const fields = line.replace(/^#HttpOnly_/, "").split("\t")
                if (fields.length < 7 || fields[0]!.startsWith("#")) {
                    continue
                }

                const domain = fields[0]!.replace(/^\./, "").toLowerCase()
                if (host === domain || host.endsWith(`.${domain}`)) {
                    jar.cookies.set(fields[5]!, fields.slice(6).join("\t"))
                }
            }

            return jar
        }

        const header = lines.join("; ").replace(/^cookie:\s*/i, "")

        // A value on its own: one word without a name in front. Trailing `=` is padding, not a separator.
        if (BARE_VALUE.test(header)) {
            jar.cookies.set(SESSION_COOKIE, header)
            return jar
        }

        for (const pair of header.split(";")) {
            const at = pair.indexOf("=")
            const name = (at === -1 ? "" : pair.slice(0, at)).trim()
            if (name !== "") {
                jar.cookies.set(name, pair.slice(at + 1).trim())
            }
        }

        return jar
    }

    /** Whether the jar holds no cookie */
    get empty(): boolean {
        return this.cookies.size === 0
    }

    /** Whether `apply` changed a cookie since the jar was parsed or `markSaved` was called */
    get changed(): boolean {
        return this.dirty
    }

    /** Forget the changes made so far, after they were saved */
    markSaved(): void {
        this.dirty = false
    }

    /**
     * Apply the `Set-Cookie` headers of a response.
     *
     * @param setCookies the headers, as `Headers.getSetCookie()` returns them
     * @post a cookie set to a value holds it; a cookie that was deleted or expired is gone
     */
    apply(setCookies: readonly string[]): void {
        for (const header of setCookies) {
            const [ pair = "", ...attributes ] = header.split(";")
            const at = pair.indexOf("=")
            const name = (at === -1 ? "" : pair.slice(0, at)).trim()
            if (name === "") {
                continue
            }

            const value = pair.slice(at + 1).trim()
            if (value === "" || attributes.some(isExpiry)) {
                // Not `||=`, which would skip the deletion once something else has changed
                const deleted = this.cookies.delete(name)
                this.dirty = this.dirty || deleted
            } else if (this.cookies.get(name) !== value) {
                this.cookies.set(name, value)
                this.dirty = true
            }
        }
    }

    /** @returns the value of the `Cookie` request header; also the form the jar is saved in */
    toString(): string {
        return [ ...this.cookies ].map(([ name, value ]) => `${name}=${value}`).join("; ")
    }
}

/** Whether a `Set-Cookie` attribute tells that the cookie is deleted */
function isExpiry(attribute: string): boolean {
    const [ name = "", value = "" ] = attribute.split("=").map(it => it.trim())

    switch (name.toLowerCase()) {
        case "max-age":
            return Number(value) <= 0
        case "expires": {
            const at = Date.parse(value)
            return !Number.isNaN(at) && at <= Date.now()
        }
        default:
            return false
    }
}
