from fastapi import APIRouter
from app.routers import detection, classification, stream, health, users, chat

api_router = APIRouter()

# Grouping all modular sub-routers
api_router.include_router(users.router)
api_router.include_router(chat.router)
api_router.include_router(detection.router)
api_router.include_router(classification.router)
api_router.include_router(stream.router)
api_router.include_router(health.router)

