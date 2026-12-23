# Add a swarm worker

1. Choose a unique name and stable claim marker, an approved base directory,
   and an available OpenCode model. Verify the Git and GitHub identities
   from the same credentials the worker will use:

   ```sh
   python3 scripts/factory/worker_identity.py check --mode legacy --step claim
   ```

   Use worker mode only after the [owner-controlled account
   trial](design/issue-729/README.md#owner-controlled-trial-required-before-enforcement-is-active).
2. Save a private configuration outside the checkout. Use real absolute paths.

   ```json
   {
     "name": "worker-extra",
     "marker": "worker-extra-8ac02f",
     "actor": "enikey87",
     "cacheScope": "operator-account",
     "model": "provider/model#variant",
     "pool": "/home/enikey/projects/mu-boxer-workers/glm-flash",
     "cwd": "/home/enikey/projects/mu-boxer-workers/worker-extra",
     "worktrees": "/home/enikey/projects/mu-boxer-workers/worktrees",
     "receiptDir": "/home/enikey/projects/mu-boxer-workers/ops/checkout-receipts"
   }
   ```

3. From the approved runtime, run the [worker
   command](AGENT_FACTORY.md#worker-owned-queue-polling) with
   `--observe --once`. Confirm that it can read the queue and reports zero
   model turns. Stop any previous loop using the same marker.
4. Start the same command without observe mode in this worker's own zmx
   session. Look at its `worker.json` and the canonical issue branch for
   the first claim. For a live trial, use a small existing eligible task
   and verify its checked merge, issue closure and publication handoff.

Keep the worker's original marker, state and task worktree after a model
limit or restart. The worker handles one task, and keeps its own timer
during queue and CI wait. The shared cache reduces GitHub reads across
workers with the same credential view.
