package dk.taskero.app

import java.util.concurrent.Callable
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutionException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.locks.ReentrantLock

internal sealed class TimedResult<out T> {
    data class Success<T>(val value: T, val elapsedMs: Long) : TimedResult<T>()
    data class TimedOut(val elapsedMs: Long) : TimedResult<Nothing>()
    data class Failed(val root: Throwable, val elapsedMs: Long) : TimedResult<Nothing>()
}

/**
 * Serializes native LLM execution on a single worker thread with bounded lock
 * wait, wall-clock timeouts, and executor rotation when a native call hangs.
 */
internal class LlmTimeoutRunner(
    private val lockWaitMs: Long,
    private val clockMs: () -> Long,
    private val executorFactory: () -> ExecutorService,
) {
    private val llmLock = ReentrantLock()
    private val executorLock = Any()
    private var executor: ExecutorService = executorFactory()

    fun <T> runLocked(
        timeoutMs: Long,
        onTimeoutAbort: () -> Unit = {},
        onErrorUnderLock: (Throwable) -> Unit = {},
        work: (AtomicBoolean) -> T,
    ): TimedResult<T> {
        val cancelled = AtomicBoolean(false)
        val doneLatch = CountDownLatch(1)
        val t0 = clockMs()
        val future: Future<T> = submit {
            try {
                if (cancelled.get()) throw InterruptedException("Cancelled before start")
                if (!llmLock.tryLock(lockWaitMs, TimeUnit.MILLISECONDS)) {
                    throw IllegalStateException("Lokal AI rydder op fra tidligere kørsel")
                }
                try {
                    if (cancelled.get()) throw InterruptedException("Cancelled before start")
                    work(cancelled)
                } catch (err: Throwable) {
                    onErrorUnderLock(err)
                    throw err
                } finally {
                    llmLock.unlock()
                }
            } finally {
                doneLatch.countDown()
            }
        }
        return try {
            TimedResult.Success(future.get(timeoutMs, TimeUnit.MILLISECONDS), (clockMs() - t0).coerceAtLeast(0L))
        } catch (_: TimeoutException) {
            cancelled.set(true)
            try { onTimeoutAbort() } catch (_: Throwable) {}
            future.cancel(true)
            awaitOrRotate(doneLatch)
            TimedResult.TimedOut((clockMs() - t0).coerceAtLeast(0L))
        } catch (err: Throwable) {
            cancelled.set(true)
            future.cancel(true)
            TimedResult.Failed(unwrapError(err), (clockMs() - t0).coerceAtLeast(0L))
        }
    }

    fun closeUnderLock(wait: Boolean, cleanup: () -> Unit) {
        val future = try {
            submit {
                val locked = try { llmLock.tryLock(2_000L, TimeUnit.MILLISECONDS) } catch (_: InterruptedException) { false }
                try {
                    cleanup()
                } finally {
                    if (locked) llmLock.unlock()
                }
            }
        } catch (_: Throwable) {
            null
        }
        if (wait && future != null) {
            try { future.get(10, TimeUnit.SECONDS) } catch (_: Throwable) {}
        }
    }

    fun shutdown() {
        synchronized(executorLock) { executor.shutdownNow() }
    }

    fun unwrapError(err: Throwable): Throwable = (err as? ExecutionException)?.cause ?: err

    private fun <T> submit(block: () -> T): Future<T> = synchronized(executorLock) {
        if (executor.isShutdown) executor = executorFactory()
        executor.submit(Callable { block() })
    }

    private fun awaitOrRotate(doneLatch: CountDownLatch) {
        val finished = try { doneLatch.await(50L, TimeUnit.MILLISECONDS) } catch (_: InterruptedException) { false }
        if (!finished) {
            synchronized(executorLock) {
                executor.shutdownNow()
                executor = executorFactory()
            }
        }
    }
}
