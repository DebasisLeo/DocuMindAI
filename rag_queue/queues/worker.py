# Compatibility import for the command shown in the earlier project instructions.
from queues.tasks import index_document_task, process_query_task

__all__ = ["index_document_task", "process_query_task"]
