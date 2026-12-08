import asyncio


def _report(task):
    if task.exception():
        print('job failed', task.exception())


async def kick(job):
    task = asyncio.create_task(job())
    task.add_done_callback(_report)
