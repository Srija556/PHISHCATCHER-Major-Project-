from flask import Flask


def register_blueprints(app: Flask) -> None:
    from ..extensions import csrf
    from .admin import bp as admin_bp
    from .api import bp as api_bp
    from .auth import bp as auth_bp
    from .extension_api import bp as extension_bp
    from .main import bp as main_bp
    from .scans import bp as scans_bp

    csrf.exempt(extension_bp)  # authenticated by API key, not cookies
    for bp in (main_bp, auth_bp, scans_bp, api_bp, extension_bp, admin_bp):
        app.register_blueprint(bp)
