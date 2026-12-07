import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { signToken } from "@/lib/auth"
import { ACCESS_CODES, TEACHER_ACCESS_MAP } from "@/lib/constants"
import { v4 as uuid } from "uuid"

/** 姓名匹配候选：去空格、「张」/「张老师」互相兼容 */
function nameCandidates(raw: string): string[] {
  const base = (raw || "").trim().replace(/\s+/g, "")
  if (!base) return []
  const withoutSuffix = base.replace(/老师$/, "")
  const set = new Set<string>([base, withoutSuffix, `${withoutSuffix}老师`])
  set.delete("")
  return Array.from(set)
}

async function createTeacherSession(teacherId: string, teacherName: string) {
  await prisma.teacherAccess.update({
    where: { id: teacherId },
    data: { lastUsedAt: new Date() },
  })

  const token = await signToken({ teacherId, teacherName })
  return { token, teacher: { id: teacherId, name: teacherName } }
}

export async function POST(request: Request) {
  try {
    const { accessCode, teacherName, action } = await request.json()

    // Registration: create a new teacher with auto-generated code
    if (action === "register") {
      if (!teacherName?.trim()) {
        return NextResponse.json({ error: "请输入您的姓名" }, { status: 400 })
      }

      // 已注册过（数据库里有同名记录）→ 引导直接登录，避免重复建账号
      const registered = await prisma.teacherAccess.findFirst({
        where: { teacherName: { in: nameCandidates(teacherName) } },
      })
      if (registered) {
        return NextResponse.json(
          { error: "该姓名已注册，直接在登录框输入姓名即可进入；如忘记访问码请联系管理员" },
          { status: 409 }
        )
      }

      // Check if teacher name already has a code
      const existingName = Object.entries(TEACHER_ACCESS_MAP).find(
        ([name]) => name === teacherName.trim()
      )
      if (existingName) {
        // Already in the map, just use existing code
        let teacherAccess = await prisma.teacherAccess.findUnique({
          where: { accessCode: existingName[1] },
        })
        if (!teacherAccess) {
          teacherAccess = await prisma.teacherAccess.create({
            data: { accessCode: existingName[1], teacherName: teacherName.trim() },
          })
        }
        const result = await createTeacherSession(teacherAccess.id, teacherAccess.teacherName)
        return NextResponse.json({ ...result, accessCode: existingName[1] })
      }

      // Generate new access code
      const newCode = `T${uuid().slice(0, 7).toUpperCase()}`
      const teacherAccess = await prisma.teacherAccess.create({
        data: {
          accessCode: newCode,
          teacherName: teacherName.trim(),
        },
      })

      const result = await createTeacherSession(teacherAccess.id, teacherAccess.teacherName)
      return NextResponse.json({ ...result, accessCode: newCode })
    }

    // 登录：单输入框，填「访问码」或「姓名」都可以
    // - 同时传 teacherName + accessCode：按「姓名 + 访问码」校验（兼容旧客户端）
    // - 只传 accessCode（单输入框）：先按访问码找，找不到再按姓名找
    const rawCode = (accessCode || "").trim()
    const rawName = (teacherName || "").trim()

    if (!rawCode && !rawName) {
      return NextResponse.json({ error: "请输入访问码或姓名" }, { status: 400 })
    }

    const code = rawCode.toUpperCase()

    // 1) 姓名 + 访问码 双重校验
    if (rawCode && rawName) {
      const byName = await prisma.teacherAccess.findMany({
        where: { teacherName: { in: nameCandidates(rawName) } },
      })
      if (byName.length === 0) {
        return NextResponse.json(
          { error: "没有找到该姓名的注册记录，请检查姓名是否正确" },
          { status: 401 }
        )
      }
      const matched = byName.find((t) => t.accessCode.toUpperCase() === code)
      if (!matched) {
        return NextResponse.json(
          { error: "姓名与访问码不匹配，请检查后重试" },
          { status: 401 }
        )
      }
      if (!matched.isActive) {
        return NextResponse.json({ error: "该账号已停用，请联系管理员" }, { status: 403 })
      }
      const result = await createTeacherSession(matched.id, matched.teacherName)
      return NextResponse.json(result)
    }

    // 2) 优先按访问码匹配
    if (rawCode) {
      let teacherAccess = await prisma.teacherAccess.findUnique({
        where: { accessCode: code },
      })

      // If not in DB but in predefined list, create the record
      if (!teacherAccess && ACCESS_CODES.includes(code)) {
        const teacherEntry = Object.entries(TEACHER_ACCESS_MAP).find(
          ([, c]) => c === code
        )
        const name = teacherEntry?.[0] || `教师_${code.slice(-4)}`

        teacherAccess = await prisma.teacherAccess.create({
          data: { accessCode: code, teacherName: name },
        })
      }

      if (teacherAccess) {
        if (!teacherAccess.isActive) {
          return NextResponse.json({ error: "该账号已停用，请联系管理员" }, { status: 403 })
        }
        const result = await createTeacherSession(
          teacherAccess.id,
          teacherAccess.teacherName
        )
        return NextResponse.json(result)
      }
    }

    // 3) 再按姓名匹配（姓名登录）
    const inputName = rawName || rawCode
    const byName = await prisma.teacherAccess.findMany({
      where: { teacherName: { in: nameCandidates(inputName) } },
    })
    if (byName.length > 0) {
      const activeOnes = byName.filter((t) => t.isActive)
      if (activeOnes.length === 0) {
        return NextResponse.json({ error: "该账号已停用，请联系管理员" }, { status: 403 })
      }
      if (activeOnes.length > 1) {
        return NextResponse.json(
          { error: "该姓名对应多个账号，请改用访问码登录，或联系管理员" },
          { status: 409 }
        )
      }
      const result = await createTeacherSession(activeOnes[0].id, activeOnes[0].teacherName)
      return NextResponse.json(result)
    }

    return NextResponse.json(
      { error: "没有找到该访问码或姓名，请检查后重试，或联系管理员" },
      { status: 401 }
    )
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}
