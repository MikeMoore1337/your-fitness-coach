"""Exercise the actual startup boundary without invoking any provider."""

from fitminiapp_api.core.config import runtime_settings


def test_runtime_ignores_legacy_model_configuration(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    (tmp_path / ".env").write_text(
        "AI_COACH_UI_ENABLED=true\nAI_COACH_PERSONAL_ENABLED=true\n"
        "NEWS_IMAGE_PROVIDER=cloudflare_workers_ai\n"
        "NEWS_IMAGE_CLOUDFLARE_API_TOKEN=synthetic\n",
        encoding="utf-8",
    )
    for key, value in {
        "AI_COACH_ENABLED": "true",
        "AI_COACH_ADAPTATION_ENABLED": "true",
        "ASSISTANCE_FEATURES": "sets,food,explain,program,report",
        "AI_COACH_PROVIDER": "groq",
        "GROQ_API_KEY": "synthetic",
        "NUTRITION_LABEL_VISION_ENABLED": "true",
        "NUTRITION_LABEL_VISION_PROVIDER": "groq",
        "PROGRAM_IMPORT_AI_ENABLED": "true",
        "PROGRAM_IMPORT_AI_DATA_POLICY": "synthetic_only",
    }.items():
        monkeypatch.setenv(key, value)
    config = runtime_settings()
    assert not config.ai_coach_enabled and not config.ai_coach_ui_enabled
    assert not config.ai_coach_personal_enabled and not config.ai_coach_adaptation_enabled
    assert not config.assistance_features and not config.groq_api_key.get_secret_value()
    assert config.ai_coach_provider == config.nutrition_label_vision_provider == "disabled"
    assert not config.nutrition_label_vision_enabled
    assert (
        not config.program_import_ai_enabled and config.program_import_ai_data_policy == "disabled"
    )
    assert config.news_image_provider == "disabled" and not config.news_image_cloudflare_api_token
