BEGIN;

ALTER TABLE public.subscription_action_events ENABLE ROW LEVEL SECURITY;

COMMIT;
