import { splitProps, type JSX } from 'solid-js'
import { classes } from './classes'
import styles from './button.module.css'

/** Props of {@link Button} */
export interface ButtonProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
    /** Visual weight of the button, `secondary` by default */
    variant?: "primary" | "secondary" | "danger"
}

/**
 * Push button that accepts every attribute of a native `<button>`.
 *
 * Does not submit the enclosing form unless `type="submit"` is given.
 */
export function Button(props: ButtonProps) {
    const [ local, rest ] = splitProps(props, [ "variant", "class" ])

    return (
        <button
            type="button"
            class={classes(styles["button"], styles[local.variant ?? "secondary"], local.class)}
            {...rest}
        />
    )
}
