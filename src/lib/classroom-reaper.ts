import { prisma } from "@/lib/prisma"
import { cleanupLessonMaterials } from "@/lib/rounds"
import { exportClassroomToExcel } from "@/services/export/excel-exporter"
import { emitClassroomUpdate, emitSessionUpdate } from "@/lib/socket-server"

/**
 * 课堂最长存活时间（默认 2 小时）。
 * 超过该时长仍未手动结束的课堂会被自动结束，避免「一直挂在进行中」。
 * 可用环境变量 CLASSROOM_MAX_DURATION_MINUTES 覆盖（例如压测时改成 1）。
 */
export const MAX_CLASSROOM_DURATION_MINUTES = Math.max(
  1,
  Number(process.env.CLASSROOM_MAX_DURATION_MINUTES || 120)
)
export const MAX_CLASSROOM_DURATION_MS = MAX_CLASSROOM_DURATION_MINUTES * 60 * 1000

/** 课堂是否已超时（未结束但已超过最长时长） */
export function isClassroomExpired(startedAt: Date | null | undefined): boolean {
  if (!startedAt) return false
  return Date.now() - new Date(startedAt).getTime() >= MAX_CLASSROOM_DURATION_MS
}

/** 课堂自动结束（超时）：结束状态 + 清资料 + 通知前端 + 导出 Excel，返回清理的资料数 */
export async function endClassroomByTimeout(currentLessonId: string): Promise<number> {
  // updateMany + status 条件：并发/重复触发时只有第一次真正更新
  await prisma.currentLesson.updateMany({
    where: { id: currentLessonId, status: "active" },
    data: { status: "ended", endedAt: new Date() },
  })

  let clearedMaterials = 0
  try {
    clearedMaterials = await cleanupLessonMaterials(currentLessonId)
  } catch (err) {
    console.error("[reaper] cleanup materials failed:", err)
  }

  try {
    const sessions = await prisma.studentSession.findMany({
      where: { currentLessonId },
      select: { id: true, status: true },
    })
    for (const s of sessions) {
      emitSessionUpdate(s.id, { status: s.status, autoEnded: true })
    }
    emitClassroomUpdate(currentLessonId, { type: "classroom_ended", reason: "timeout" })
  } catch (err) {
    console.error("[reaper] emit socket events failed:", err)
  }

  // Fire-and-forget：保留原有的课堂导出行为
  exportClassroomToExcel(currentLessonId).catch((err) =>
    console.error("[reaper] classroom export failed:", err)
  )

  return clearedMaterials
}

/** 懒判定：当前课堂已超时则立即结束它（供 join / dashboard 等入口调用） */
export async function endClassroomIfExpired(currentLessonId: string): Promise<boolean> {
  const cl = await prisma.currentLesson.findUnique({
    where: { id: currentLessonId },
    select: { id: true, status: true, startedAt: true },
  })
  if (!cl || cl.status !== "active" || !isClassroomExpired(cl.startedAt)) return false
  await endClassroomByTimeout(cl.id)
  return true
}

/** 巡检：结束所有超时的进行中课堂 */
export async function reapExpiredClassrooms(): Promise<{ ended: number; ids: string[] }> {
  const cutoff = new Date(Date.now() - MAX_CLASSROOM_DURATION_MS)
  const expired = await prisma.currentLesson.findMany({
    where: { status: "active", startedAt: { lt: cutoff } },
    select: { id: true },
    orderBy: { startedAt: "asc" },
  })

  const ids: string[] = []
  for (const cl of expired) {
    try {
      await endClassroomByTimeout(cl.id)
      ids.push(cl.id)
    } catch (err) {
      console.error(`[reaper] failed to end ${cl.id}:`, err)
    }
  }
  return { ended: ids.length, ids }
}

let reaperStarted = false

/**
 * 启动后台巡检：启动时先跑一次（清理历史遗留课堂），之后每分钟一次。
 * 只应调用一次（server.ts 启动时）。
 */
export function startClassroomReaper() {
  if (reaperStarted) return
  reaperStarted = true

  const tick = async () => {
    try {
      const { ended } = await reapExpiredClassrooms()
      if (ended > 0) {
        console.log(
          `[reaper] 自动结束了 ${ended} 个超过 ${MAX_CLASSROOM_DURATION_MINUTES} 分钟的课堂`
        )
      }
    } catch (err) {
      console.error("[reaper] run failed:", err)
    }
  }

  void tick()
  const timer = setInterval(tick, 60_000)
  // 不阻止进程退出（测试/本地热重启更友好）
  if (typeof timer.unref === "function") timer.unref()
  console.log(
    `> 课堂自动结束已启用：进行中课堂最长 ${MAX_CLASSROOM_DURATION_MINUTES} 分钟，每分钟巡检`
  )
  return timer
}
