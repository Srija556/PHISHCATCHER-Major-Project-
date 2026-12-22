import os

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")

from app import create_app  # noqa: E402

app = create_app()

if __name__ == "__main__":
    # The auto-reloader is opt-in (FLASK_RELOAD=1): with TensorFlow loaded it can restart or
    # drop the process on Windows, which looks like the server silently stopping.
    app.run(host=os.getenv("HOST", "127.0.0.1"), port=int(os.getenv("PORT", 5000)), debug=app.config["DEBUG"],
            use_reloader=os.getenv("FLASK_RELOAD") == "1")
