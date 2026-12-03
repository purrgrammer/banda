/**
 * Every process's command line in the box, one per line, its words each followed by a space: the computer's box ships
 * no procps, so a command that counts processes reads /proc. A missing `pgrep` would print its error instead, which a
 * wait for any output takes for the process. Silenced before the read: a process that exits between the glob and the
 * read leaves no `cmdline`, and the shell reports a redirection it cannot open on the stderr it has at that moment, so
 * `2>/dev/null` must come before `<`, or its error joins the listing.
 */
export const PROCESSES = "for p in /proc/[0-9]*; do tr '\\0' ' ' 2>/dev/null < $p/cmdline; echo; done";
