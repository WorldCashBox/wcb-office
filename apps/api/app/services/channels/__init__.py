"""Delivery channels for Office notifications (web inbox now; telegram later)."""

from app.services.channels.router import ChannelRouter, DeliveryResult, render_message

__all__ = ["ChannelRouter", "DeliveryResult", "render_message"]
