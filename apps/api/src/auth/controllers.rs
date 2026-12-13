use super::{
    models::{AuthError, OnboardingStatus, OnboardingStep},
    requests::{MagicLinkRequest, RedeemMagicLinkRequest},
    responses::{
        AccountResponse, AuthenticationResponse, MagicLinkAccepted, OnboardingResponse, Problem,
        TokenPairResponse,
    },
    services::AuthApplication,
};
use actix_web::{
    delete, get,
    http::{header, StatusCode},
    post, put, web, HttpRequest, HttpResponse,
};
use std::net::IpAddr;

fn request_ip(request: &HttpRequest) -> String {
    let Some(peer) = request.peer_addr().map(|peer| peer.ip().to_canonical()) else {
        return "unknown".to_owned();
    };
    if request
        .app_data::<TrustedSignInProxy>()
        .is_some_and(|proxy| proxy.0 == peer)
    {
        let mut values = request.headers().get_all("x-forwarded-for");
        if let (Some(value), None) = (values.next(), values.next()) {
            if let Some(client) = value
                .to_str()
                .ok()
                .and_then(|value| value.trim().parse::<IpAddr>().ok())
            {
                return client.to_canonical().to_string();
            }
        }
    }
    peer.to_string()
}

/// A single directly connected proxy that replaces untrusted client-IP headers.
pub struct TrustedSignInProxy(pub IpAddr);

fn problem(status: StatusCode, title: &'static str, code: &'static str) -> HttpResponse {
    HttpResponse::build(status)
        .content_type("application/problem+json")
        .json(Problem {
            r#type: "about:blank",
            title,
            status: status.as_u16(),
            code,
        })
}

fn rate_limited(retry_after_seconds: i64) -> HttpResponse {
    HttpResponse::TooManyRequests()
        .insert_header((header::RETRY_AFTER, retry_after_seconds.to_string()))
        .content_type("application/problem+json")
        .json(Problem {
            r#type: "about:blank",
            title: "Too many requests",
            status: StatusCode::TOO_MANY_REQUESTS.as_u16(),
            code: "rate_limited",
        })
}

fn unauthorized() -> HttpResponse {
    problem(
        StatusCode::UNAUTHORIZED,
        "Authentication failed",
        "authentication_failed",
    )
}

fn bearer_token(request: &HttpRequest) -> Option<&str> {
    request
        .headers()
        .get(header::AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")
        .filter(|token| !token.is_empty())
}

#[utoipa::path(
    post,
    path = "/auth/magic-links",
    request_body = MagicLinkRequest,
    responses(
        (status = 202, description = "Request accepted without revealing account existence", body = MagicLinkAccepted),
        (status = 400, description = "Malformed email address or domain that does not receive mail", body = Problem, content_type = "application/problem+json"),
        (status = 429, description = "Magic-link request limit exceeded", body = Problem, content_type = "application/problem+json"),
        (status = 503, description = "Email domain lookup or delivery is temporarily unavailable", body = Problem, content_type = "application/problem+json")
    )
)]
#[post("/auth/magic-links")]
pub async fn request_magic_link(
    state: web::Data<AuthApplication>,
    request: HttpRequest,
    body: web::Json<MagicLinkRequest>,
) -> HttpResponse {
    let ip = request_ip(&request);
    match state
        .request_magic_link(&body.email, &ip, body.time_zone.as_deref())
        .await
    {
        Ok(challenge_id) => HttpResponse::Accepted().json(MagicLinkAccepted {
            challenge_id,
            message: "If the address can receive mail, a sign-in link and code will be sent."
                .to_owned(),
        }),
        Err(AuthError::InvalidRequest) => {
            problem(StatusCode::BAD_REQUEST, "Invalid request", "invalid_email")
        }
        Err(AuthError::EmailDomain(super::EmailDomainError::NoMail)) => problem(
            StatusCode::BAD_REQUEST,
            "Email domain does not receive mail",
            "email_domain_no_mail",
        ),
        Err(AuthError::EmailDomain(super::EmailDomainError::Unavailable)) => problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "Email domain could not be checked",
            "email_domain_unavailable",
        ),
        Err(AuthError::RateLimited {
            retry_after_seconds,
        }) => rate_limited(retry_after_seconds),
        Err(AuthError::EmailDelivery) => problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "Email delivery unavailable",
            "email_delivery_failed",
        ),
        Err(_) => problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "Service unavailable",
            "database_unavailable",
        ),
    }
}

#[utoipa::path(
    post,
    path = "/auth/magic-links/redeem",
    request_body = RedeemMagicLinkRequest,
    responses(
        (status = 200, description = "Magic link redeemed and session created", body = AuthenticationResponse),
        (status = 400, description = "Invalid request", body = Problem, content_type = "application/problem+json"),
        (status = 401, description = "Magic link is invalid, expired, or used", body = Problem, content_type = "application/problem+json"),
        (status = 503, description = "Service unavailable", body = Problem, content_type = "application/problem+json")
    )
)]
#[post("/auth/magic-links/redeem")]
pub async fn redeem_magic_link(
    state: web::Data<AuthApplication>,
    body: web::Json<RedeemMagicLinkRequest>,
) -> HttpResponse {
    redemption_response(state.redeem_magic_link(&body.token).await)
}

#[utoipa::path(
    post,
    path = "/auth/sign-in-codes/redeem",
    request_body = super::requests::RedeemSignInCodeRequest,
    responses(
        (status = 200, body = AuthenticationResponse),
        (status = 401, description = "Code is invalid, expired, used, or locked", body = Problem),
        (status = 503, body = Problem)
    )
)]
#[post("/auth/sign-in-codes/redeem")]
pub async fn redeem_sign_in_code(
    state: web::Data<AuthApplication>,
    body: web::Json<super::requests::RedeemSignInCodeRequest>,
) -> HttpResponse {
    redemption_response(
        state
            .redeem_sign_in_code(body.challenge_id, &body.code)
            .await,
    )
}

fn redemption_response(
    result: Result<super::models::AuthenticatedSession, AuthError>,
) -> HttpResponse {
    match result {
        Ok(session) => HttpResponse::Ok().json(AuthenticationResponse::from(session)),
        Err(AuthError::Unauthorized) => unauthorized(),
        Err(AuthError::Internal) => problem(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Internal server error",
            "token_issue_failed",
        ),
        Err(_) => problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "Service unavailable",
            "database_unavailable",
        ),
    }
}

#[utoipa::path(
    post,
    path = "/auth/token/refresh",
    security(("refreshBearer" = [])),
    responses(
        (status = 200, description = "Refresh token rotated", body = TokenPairResponse),
        (status = 401, description = "Refresh token is invalid, expired, revoked, or reused", body = Problem, content_type = "application/problem+json"),
        (status = 503, description = "Service unavailable", body = Problem, content_type = "application/problem+json")
    )
)]
#[post("/auth/token/refresh")]
pub async fn refresh_token(
    state: web::Data<AuthApplication>,
    request: HttpRequest,
) -> HttpResponse {
    let Some(token) = bearer_token(&request) else {
        return unauthorized();
    };
    match state.refresh_token(token).await {
        Ok(tokens) => HttpResponse::Ok().json(TokenPairResponse::from(tokens)),
        Err(AuthError::Unauthorized) => unauthorized(),
        Err(AuthError::Internal) => problem(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Internal server error",
            "token_issue_failed",
        ),
        Err(_) => problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "Service unavailable",
            "database_unavailable",
        ),
    }
}

#[utoipa::path(
    delete,
    path = "/auth/session/current",
    security(("refreshBearer" = [])),
    responses(
        (status = 204, description = "Current refresh Session revoked"),
        (status = 401, description = "Refresh token is invalid", body = Problem, content_type = "application/problem+json"),
        (status = 503, description = "Service unavailable", body = Problem, content_type = "application/problem+json")
    )
)]
#[delete("/auth/session/current")]
pub async fn revoke_current_session(
    state: web::Data<AuthApplication>,
    request: HttpRequest,
) -> HttpResponse {
    let Some(token) = bearer_token(&request) else {
        return unauthorized();
    };
    match state.revoke_current_session(token).await {
        Ok(()) => HttpResponse::NoContent().finish(),
        Err(AuthError::Unauthorized) => unauthorized(),
        Err(_) => problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "Service unavailable",
            "database_unavailable",
        ),
    }
}

#[utoipa::path(
    get,
    path = "/account/me",
    security(("accessBearer" = [])),
    responses(
        (status = 200, description = "Authenticated account", body = AccountResponse),
        (status = 401, description = "Access token is invalid or expired", body = Problem, content_type = "application/problem+json"),
        (status = 503, description = "Service unavailable", body = Problem, content_type = "application/problem+json")
    )
)]
#[get("/account/me")]
pub async fn current_account(
    state: web::Data<AuthApplication>,
    request: HttpRequest,
) -> HttpResponse {
    let Some(token) = bearer_token(&request) else {
        return unauthorized();
    };
    match state.current_account(token).await {
        Ok(account) => HttpResponse::Ok().json(AccountResponse::from(account)),
        Err(AuthError::Unauthorized) => unauthorized(),
        Err(_) => problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "Service unavailable",
            "database_unavailable",
        ),
    }
}

#[utoipa::path(
    put,
    path = "/account/me/onboarding/welcome",
    security(("accessBearer" = [])),
    responses(
        (status = 200, description = "Current onboarding status", body = OnboardingResponse),
        (status = 401, description = "Access token is invalid or expired", body = Problem, content_type = "application/problem+json"),
        (status = 503, description = "Service unavailable", body = Problem, content_type = "application/problem+json")
    )
)]
#[put("/account/me/onboarding/welcome")]
pub async fn finish_welcome(
    state: web::Data<AuthApplication>,
    request: HttpRequest,
) -> HttpResponse {
    let Some(token) = bearer_token(&request) else {
        return unauthorized();
    };
    onboarding_response(
        state
            .advance_onboarding(token, OnboardingStep::Welcome)
            .await,
    )
}

#[utoipa::path(
    put,
    path = "/account/me/onboarding/tour",
    security(("accessBearer" = [])),
    responses(
        (status = 200, description = "Current onboarding status", body = OnboardingResponse),
        (status = 401, description = "Access token is invalid or expired", body = Problem, content_type = "application/problem+json"),
        (status = 503, description = "Service unavailable", body = Problem, content_type = "application/problem+json")
    )
)]
#[put("/account/me/onboarding/tour")]
pub async fn finish_tour(state: web::Data<AuthApplication>, request: HttpRequest) -> HttpResponse {
    let Some(token) = bearer_token(&request) else {
        return unauthorized();
    };
    onboarding_response(state.advance_onboarding(token, OnboardingStep::Tour).await)
}

fn onboarding_response(result: Result<OnboardingStatus, AuthError>) -> HttpResponse {
    match result {
        Ok(onboarding_status) => HttpResponse::Ok().json(OnboardingResponse { onboarding_status }),
        Err(AuthError::Unauthorized) => unauthorized(),
        Err(_) => problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "Service unavailable",
            "database_unavailable",
        ),
    }
}
