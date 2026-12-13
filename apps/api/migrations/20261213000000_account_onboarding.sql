ALTER TABLE users ADD COLUMN onboarding_status text NOT NULL DEFAULT 'handled'
    CHECK (onboarding_status IN ('welcome_pending', 'tour_pending', 'handled'));
