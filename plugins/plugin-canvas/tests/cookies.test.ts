import { describe, expect, it } from 'vitest'
import { CookieJar } from '../server/cookies'

const HOST = "canvas.example.edu"

describe("CookieJar", () => {
    it("reads the value of a Cookie header, with or without its name", () => {
        expect(CookieJar.parse("canvas_session=abc; _csrf_token=x=y", HOST).toString()).toBe("canvas_session=abc; _csrf_token=x=y")
        expect(CookieJar.parse("Cookie: canvas_session=abc;log_session_id=1\n", HOST).toString()).toBe("canvas_session=abc; log_session_id=1")
    })

    it("takes a value on its own as the session cookie", () => {
        expect(CookieJar.parse("  AbC-123_x.y+z  \n", HOST).toString()).toBe("canvas_session=AbC-123_x.y+z")
        // Padding at the end is part of the value, not a name with an empty value
        expect(CookieJar.parse("YWJjZA==", HOST).toString()).toBe("canvas_session=YWJjZA==")
        // A name in front, or more than one cookie, is still read as a Cookie header
        expect(CookieJar.parse("canvas_session=abc", HOST).toString()).toBe("canvas_session=abc")
        expect(CookieJar.parse("other=abc", HOST).toString()).toBe("other=abc")
    })

    it("keeps only the cookies of the host from a cookies.txt export", () => {
        const exported = [
            "# Netscape HTTP Cookie File",
            ".example.edu\tTRUE\t/\tFALSE\t1893456000\t_ga\tGA1",
            ".other.example.edu\tTRUE\t/\tTRUE\t0\tticket\tSECRET-OF-ANOTHER-SITE",
            "canvas.example.edu\tFALSE\t/\tTRUE\t0\t_csrf_token\ttoken",
            "#HttpOnly_canvas.example.edu\tFALSE\t/\tTRUE\t0\tcanvas_session\tabc",
            "notcanvas.example.edu\tFALSE\t/\tTRUE\t0\tcanvas_session\twrong"
        ].join("\n")

        expect(CookieJar.parse(exported, HOST).toString()).toBe("_ga=GA1; _csrf_token=token; canvas_session=abc")
    })

    it("is empty when nothing applies to the host", () => {
        expect(CookieJar.parse("other.example.edu\tFALSE\t/\tTRUE\t0\tcanvas_session\tabc", HOST).empty).toBe(true)
        expect(CookieJar.parse("   ", HOST).empty).toBe(true)
    })

    it("applies renewed and deleted cookies and tells whether anything changed", () => {
        const jar = CookieJar.parse("canvas_session=old; log_session_id=1; gone=1; expired=1", HOST)
        expect(jar.changed).toBe(false)

        jar.apply([ "log_session_id=1; path=/; secure; HttpOnly" ])
        expect(jar.changed).toBe(false)

        jar.apply([
            "canvas_session=new; path=/; secure; HttpOnly; SameSite=None",
            "gone=; path=/; Max-Age=0",
            "expired=x; path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
            "kept=1; path=/; Expires=Fri, 01 Jan 2100 00:00:00 GMT"
        ])
        expect(jar.changed).toBe(true)
        expect(jar.toString()).toBe("canvas_session=new; log_session_id=1; kept=1")

        jar.markSaved()
        expect(jar.changed).toBe(false)
    })
})
