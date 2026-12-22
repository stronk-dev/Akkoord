-- Datumvragen standaard aan (band leader's decision, 22 Dec 2026): a date
-- ask (Kun je?) is its own notice kind, "datum", on by default for push and
-- mail. People who never changed their choice (still exactly the old
-- default) get it; any explicit choice stays as it was. New addresses get it
-- from mail.go, new devices from notify.ts.
UPDATE mail_addresses SET kinds = 'requests,events,datum'
  WHERE kinds IN ('events,requests', 'requests,events');
UPDATE push_subscriptions SET kinds = CASE kinds
    WHEN 'talk,requests,events,wbw' THEN 'talk,mededeling,requests,events,datum,wbw'
    WHEN 'talk,mededeling,requests,events,wbw' THEN 'talk,mededeling,requests,events,datum,wbw'
    WHEN 'talk,requests,events,wbw,beheer' THEN 'talk,mededeling,requests,events,datum,wbw,beheer'
    WHEN 'talk,mededeling,requests,events,wbw,beheer' THEN 'talk,mededeling,requests,events,datum,wbw,beheer'
  END
  WHERE kinds IN ('talk,requests,events,wbw', 'talk,mededeling,requests,events,wbw',
    'talk,requests,events,wbw,beheer', 'talk,mededeling,requests,events,wbw,beheer');
