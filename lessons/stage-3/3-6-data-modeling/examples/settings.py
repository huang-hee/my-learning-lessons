# region model
import os
from pathlib import Path
from tempfile import TemporaryDirectory

from pydantic import Field, SecretStr, ValidationError
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="AGENT_", hide_input_in_errors=True)

    port: int = Field(default=8000, ge=1, le=65535)
    debug: bool = False
    allowed_origins: list[str] = []
    llm_api_key: SecretStr


# endregion model


# region load
os.environ.update(
    {
        "AGENT_PORT": "9000",
        "AGENT_DEBUG": "false",
        "AGENT_ALLOWED_ORIGINS": '["http://localhost:5173"]',
        "AGENT_LLM_API_KEY": "demo-key-not-real",
    }
)
settings = Settings()
print(settings)
print("真正要用时：", len(settings.llm_api_key.get_secret_value()), "个字符")
print('bool("false")：', bool("false"))
# endregion load


# region missing
os.environ["AGENT_PORT"] = "99999"
del os.environ["AGENT_LLM_API_KEY"]
try:
    Settings()
except ValidationError as error:
    for issue in error.errors(include_input=False):
        print("启动失败：", issue["loc"][0], issue["msg"])
# endregion missing


# region dotenv
with TemporaryDirectory() as folder:
    env_file = Path(folder, ".env")
    env_file.write_text("AGENT_PORT=7000\nCOMPOSE_PROJECT_NAME=demo\n", encoding="utf-8")
    os.environ.update({"AGENT_PORT": "9000", "AGENT_LLM_API_KEY": "demo-key-not-real"})
    try:
        Settings(_env_file=env_file)
    except ValidationError as error:
        issue = error.errors(include_input=False)[0]
        print(".env 里有别的程序的变量：", issue["loc"][0], issue["msg"])

    class RelaxedSettings(Settings):
        model_config = SettingsConfigDict(env_file=env_file, extra="ignore")

    print("环境变量和 .env 都写了端口，用的是：", RelaxedSettings().port)
# endregion dotenv
