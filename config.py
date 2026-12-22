"""Application configuration.

All secrets come from environment variables (see .env.example). Nothing
sensitive is hard-coded here.
"""
import os
from datetime import timedelta
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")


def _bool(name: str, default: bool = False) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, default))
    except (TypeError, ValueError):
        return default


class Config:
    SECRET_KEY = os.getenv("SECRET_KEY")
    SQLALCHEMY_DATABASE_URI = os.getenv(
        "DATABASE_URL", f"sqlite:///{BASE_DIR / 'instance' / 'phishcatcher.db'}"
    )
    SQLALCHEMY_TRACK_MODIFICATIONS = False

    # Sessions / cookies
    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SAMESITE = "Lax"
    SESSION_COOKIE_SECURE = _bool("SESSION_COOKIE_SECURE", False)
    REMEMBER_COOKIE_HTTPONLY = True
    REMEMBER_COOKIE_DURATION = timedelta(days=14)
    PERMANENT_SESSION_LIFETIME = timedelta(hours=12)
    WTF_CSRF_TIME_LIMIT = None

    # Uploads
    MAX_CONTENT_LENGTH = _int("MAX_UPLOAD_MB", 25) * 1024 * 1024
    UPLOAD_DIR = BASE_DIR / "instance" / "uploads"

    # Machine learning
    DATASET_PATH = BASE_DIR / "data" / "raw" / "Phishing_Legitimate_full.arff"
    MODEL_DIR = BASE_DIR / "instance" / "models"
    ANN_BACKEND = os.getenv("ANN_BACKEND", "auto")  # auto | keras | sklearn
    ANN_EPOCHS = _int("ANN_EPOCHS", 150)
    ANN_BATCH_SIZE = _int("ANN_BATCH_SIZE", 64)
    STACKING_CV = _int("STACKING_CV", 5)
    RANDOM_STATE = _int("RANDOM_STATE", 42)

    # Scanning
    FETCH_TIMEOUT = float(os.getenv("FETCH_TIMEOUT", 6))
    FETCH_MAX_BYTES = _int("FETCH_MAX_BYTES", 2 * 1024 * 1024)
    ALLOW_PRIVATE_FETCH = _bool("ALLOW_PRIVATE_FETCH", False)
    ENRICHMENT_ENABLED = _bool("ENRICHMENT_ENABLED", True)
    SAFE_BROWSING_API_KEY = os.getenv("SAFE_BROWSING_API_KEY", "")
    BATCH_MAX_URLS = _int("BATCH_MAX_URLS", 50)
    # The training data predates HTTPS adoption (98-99.6% of both classes are HTTP), so the
    # model learned HTTPS as a weak phishing signal. When enabled, NoHttps is fed to the model
    # as the training-majority value and TLS is judged by the reputation layer instead.
    HTTPS_DRIFT_CORRECTION = _bool("HTTPS_DRIFT_CORRECTION", True)
    # Without page content the model is unreliable; cap model-only verdicts at Suspicious.
    URL_ONLY_CAP = _bool("URL_ONLY_CAP", True)
    EXTENSION_HTML_MAX_BYTES = _int("EXTENSION_HTML_MAX_BYTES", 1024 * 1024)

    # Risk thresholds on the 0-100 risk score (engineering assumption, configurable)
    RISK_SUSPICIOUS = _int("RISK_SUSPICIOUS", 35)
    RISK_HIGH = _int("RISK_HIGH", 60)
    RISK_CRITICAL = _int("RISK_CRITICAL", 85)

    # Rate limits (requests per minute)
    SCAN_RATE_LIMIT = _int("SCAN_RATE_LIMIT", 30)
    LOGIN_RATE_LIMIT = _int("LOGIN_RATE_LIMIT", 10)

    LOG_LEVEL = os.getenv("LOG_LEVEL", "INFO")


class DevelopmentConfig(Config):
    DEBUG = True
    SECRET_KEY = Config.SECRET_KEY or "dev-only-insecure-key-change-me"


class ProductionConfig(Config):
    DEBUG = False
    SESSION_COOKIE_SECURE = _bool("SESSION_COOKIE_SECURE", True)


class TestingConfig(Config):
    TESTING = True
    SECRET_KEY = "test-secret"
    SQLALCHEMY_DATABASE_URI = "sqlite:///:memory:"
    WTF_CSRF_ENABLED = False
    ENRICHMENT_ENABLED = False
    ANN_BACKEND = "sklearn"
    ANN_EPOCHS = 5
    STACKING_CV = 2
    SCAN_RATE_LIMIT = 1000
    LOGIN_RATE_LIMIT = 1000


CONFIGS = {
    "development": DevelopmentConfig,
    "production": ProductionConfig,
    "testing": TestingConfig,
}
