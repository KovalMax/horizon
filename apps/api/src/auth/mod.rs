pub mod controllers;
mod email;
mod email_domain;
mod factories;
mod jwt_tokens;
mod models;
mod repositories;
mod requests;
mod responses;
mod services;
mod token_service;

pub use controllers::{
    current_account, finish_tour, finish_welcome, redeem_magic_link, redeem_sign_in_code,
    refresh_token, request_magic_link, revoke_current_session,
};
pub use email::{EmailSender, SmtpEmailSender};
pub(crate) use email_domain::normalize_email;
pub use email_domain::EmailDomainError;
pub use factories::AuthSettings;
pub use models::{
    AccessPrincipal, Account, AuthError, AuthenticatedSession, OnboardingStatus, OnboardingStep,
    TokenSet,
};
pub use repositories::{AuthRepository, PostgresAuthRepository, SignInProof};
pub use requests::{MagicLinkRequest, RedeemMagicLinkRequest, RedeemSignInCodeRequest};
pub use responses::{
    AccountResponse, AuthenticationResponse, MagicLinkAccepted, OnboardingResponse, Problem,
    TokenPairResponse,
};
// Compatibility names preserve the public response vocabulary used by existing consumers.
pub type AuthenticationResult = AuthenticationResponse;
pub type TokenPair = TokenPairResponse;
pub use services::AuthApplication;
pub use token_service::TokenService;
pub type AuthState = AuthApplication;
