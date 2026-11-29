---
sidebar_position: 11
title: Server setup
---

# Server setup

Requests need nothing beyond what gondol apps already have: the `entity_api_*` functions and the
`app-router` edge function. SUB and PUB need Supabase Realtime set up for them. In Spacify it is one
migration, `20261129150000_hermes_realtime.sql`:

```sql
-- PUB: private broadcast topics hm:<user id>:<topic>, the user's own only.
CREATE POLICY "Hermes topics: own listen" ON realtime.messages
  FOR SELECT TO authenticated
  USING (
    realtime.messages.extension = 'broadcast'
    AND split_part((SELECT realtime.topic()), ':', 1) = 'hm'
    AND split_part((SELECT realtime.topic()), ':', 2) = (SELECT auth.uid())::text
  );

CREATE POLICY "Hermes topics: own send" ON realtime.messages
  FOR INSERT TO authenticated
  WITH CHECK ( /* the same */ );

-- SUB on entities: the audit trail over Realtime (event_log's RLS still applies).
ALTER PUBLICATION supabase_realtime ADD TABLE public.event_log;
```

The migration skips both where `realtime.messages` or the `supabase_realtime` publication doesn't
exist. Then:

- **Without the policies** private channels can't be joined: PUBs reach only listeners in the same
  page.
- **Without `event_log` in the publication** SUBs hear PUBs but no entity changes.

For another gondol app, add the same policies and publication, and make sure the audit trail
(`event_log`, `log_event()`) is in place.
