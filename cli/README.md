# stp

The Security Threat Pulse command line. It reads the free public API at
https://securitythreatpulse.com (no key) and prints this week's exploited security flaws, single
events, stack checks and changes. Zero dependencies. Node 20 or later.

```
node cli/stp.mjs brief
node cli/stp.mjs events --verdict act_now
node cli/stp.mjs check Fortinet PAN-OS Ivanti
node cli/stp.mjs event <id> --json
```

Not published to npm yet. Once it is: `npx security-threat-pulse brief`.

Docs: https://securitythreatpulse.com/docs/api
