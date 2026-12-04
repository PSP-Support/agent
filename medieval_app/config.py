from dataclasses import dataclass
import os

@dataclass(frozen=True)
class Settings:
    token: str
    database_url: str
    owner_id: int
    port: int
    session_secret: str
    database_ssl: str

def load():
    mode=(os.getenv("APP_ENV") or "production").strip().lower()
    if mode not in ("production","test"): raise ValueError("APP_ENV must be production or test")
    tk="TEST_BOT_TOKEN" if mode=="test" else "BOT_TOKEN"
    dk="TEST_DATABASE_URL" if mode=="test" else "DATABASE_URL"
    ok="TEST_OWNER_TELEGRAM_ID" if mode=="test" else "OWNER_TELEGRAM_ID"
    token=os.getenv(tk,"").strip(); db=os.getenv(dk,"").strip(); owner=os.getenv(ok,"").strip()
    if not token or not db or not owner: raise ValueError(f"{tk}, {dk}, and {ok} are required")
    if mode=="test" and db==os.getenv("DATABASE_URL"): raise ValueError("Test database must be separate")
    secret=(os.getenv("WEB_ADMIN_SESSION_SECRET") or "").strip()
    if len(secret)<32: raise ValueError("WEB_ADMIN_SESSION_SECRET must be at least 32 characters")
    return Settings(token,db,int(owner),int(os.getenv("PORT","3000")),secret,(os.getenv("DATABASE_SSL") or "auto").lower())
