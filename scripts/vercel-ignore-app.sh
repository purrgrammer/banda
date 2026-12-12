#!/bin/sh
# Vercel's ignored build step for the hosted app (web/vercel.json, a Vercel project of its own whose root is web/):
# 0 skips the deploy, 1 builds it. app.banda.rocks is a rolling release: every commit on `main`, the project's
# production branch, is built and served. Other branches and pull requests make no
# deployment at all (`git.deploymentEnabled` there); this step is the net under that rule, should it ever be dropped.
# A newer app reaches daemons people installed: it says the API it speaks (`x-banda-api`) and, when the daemon
# speaks an older one, tells the owner to update banda on the computer, so main's app is safe to serve to them.
[ "$VERCEL_GIT_COMMIT_REF" != main ]
