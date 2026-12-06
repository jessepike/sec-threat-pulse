# stp

The Security Threat Pulse command line. It reads the free public API at
https://securitythreatpulse.com (no key) and prints this week's exploited security flaws, single
events, stack checks and changes. Zero dependencies. Node 20 or later.

```
npx security-threat-pulse brief
npx security-threat-pulse events --verdict act_now
npx security-threat-pulse check Fortinet PAN-OS Ivanti
npx security-threat-pulse event <id> --json
```

Or install it once with `npm install -g security-threat-pulse` and run `stp brief`. From a clone of
the repository: `node cli/stp.mjs brief`.

Docs: https://securitythreatpulse.com/docs/api
