import asyncio


async def kick(job):
    asyncio.create_task(job())
