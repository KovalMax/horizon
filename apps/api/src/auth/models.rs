use chrono::{DateTime, Utc};
use uuid::Uuid;

pub(super) const ACCESS_TOKEN_TTL_SECONDS: i64 = 10 * 60;
pub(super) const MAGIC_LINK_TTL_MINUTES: i64 = 30;
pub(super) const REFRESH_IDLE_DAYS: i64 = 30;
pub(super) const SESSION_ABSOLUTE_DAYS: i64 = 90;
pub(super) const MAGIC_LINK_IP_PER_MINUTE_LIMIT: i64 = 20;
pub(super) const MAGIC_LINK_RESEND_COOLDOWN_SECONDS: i64 = 30;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Account {
    pub id: Uuid,
    pub email: String,
    pub onboarding_status: OnboardingStatus,
}

#[derive(
    Clone,
    Copy,
    Debug,
    PartialEq,
    Eq,
    serde::Serialize,
    serde::Deserialize,
    sqlx::Type,
    utoipa::ToSchema,
)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
pub enum OnboardingStatus {
    WelcomePending,
    TourPending,
    Handled,
}

#[derive(Clone, Copy)]
pub enum OnboardingStep {
    Welcome,
    Tour,
}

impl OnboardingStep {
    pub(super) fn transition(self) -> (OnboardingStatus, OnboardingStatus) {
        use OnboardingStatus::*;
        match self {
            Self::Welcome => (WelcomePending, TourPending),
            Self::Tour => (TourPending, Handled),
        }
    }
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TokenSet {
    pub access_token: String,
    pub access_expires_in: i64,
    pub refresh_token: String,
    pub refresh_expires_at: DateTime<Utc>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AuthenticatedSession {
    pub account: Account,
    pub tokens: TokenSet,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AccessPrincipal {
    pub user_id: Uuid,
    pub session_id: Uuid,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AuthError {
    InvalidRequest,
    EmailDomain(super::EmailDomainError),
    RateLimited { retry_after_seconds: i64 },
    Unauthorized,
    Unavailable,
    EmailDelivery,
    Internal,
}
