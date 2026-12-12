ALTER TABLE reservations ADD COLUMN IF NOT EXISTS arrival_email_sent_at timestamptz;

CREATE INDEX IF NOT EXISTS reservations_arrivals_due_idx ON reservations(check_in)
  WHERE kind = 'booking' AND status = 'confirmed' AND payment_provider = 'tilopay'
    AND payment_environment = 'Production' AND arrival_email_sent_at IS NULL;

CREATE TABLE IF NOT EXISTS dome_arrival_settings (
  dome text PRIMARY KEY CHECK (dome IN ('domo-amplio', 'domo-romantico')),
  encrypted_details text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
