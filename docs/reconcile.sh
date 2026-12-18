#!/bin/bash
# Historical reconciliation workflow retired after BubbleBeam consolidation.
# The referenced daily build worktrees and Ventura topology no longer exist.
set -u
printf '%s\n' \
  'RETIRED: docs/reconcile.sh is historical and must not be run.' \
  'Use the private BubbleBeam ops repository for current pins, topology, recovery state, and approval gates.' >&2
exit 2
