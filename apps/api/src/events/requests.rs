use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
pub struct CreateEventRequest {
    pub title: String,
    /// RFC 3339 timestamp with an explicit offset.
    pub starts_at: String,
    /// RFC 3339 timestamp with an explicit offset; must be after `starts_at`.
    pub ends_at: Option<String>,
    /// IANA timezone name, for example `Europe/Berlin`.
    pub time_zone: String,
    pub all_day: bool,
    pub location: Option<String>,
    pub notes: Option<String>,
    /// One of `daily`, `weekly`, or `monthly`.
    pub recurrence: Option<String>,
    /// Inclusive last occurrence date in the series timezone. `None` means no end date.
    pub recurrence_ends_on: Option<String>,
    /// Private reminders for the caller. Omit to keep existing choices, or send an empty list to clear them.
    /// For all-day events, only day-based offsets are delivered, at 9 a.m. in the event timezone.
    pub my_reminder_offsets_minutes: Option<Vec<i32>>,
}

#[derive(Clone, Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct EventRangeQuery {
    /// First local calendar date to include, inclusive.
    pub start_date: String,
    /// Last local calendar date to include, inclusive (maximum 90 days after start).
    pub end_date: String,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Clone, Debug, Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct EventListQuery {
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    /// With space_ids, return only the first occurrence on or after this local date.
    pub next_from: Option<String>,
    /// Comma-separated Space IDs for next_from.
    pub space_ids: Option<String>,
    /// With a date range, also preview the next occurrence from this date.
    pub preview_next_from: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}
